import base64
import re
import html as html_lib
import smtplib
import ssl
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid
import httpx
from app.core.config import settings


def _html_to_plain_text(html_content: str) -> str:
    """Converts HTML email body to clean readable plain text for multipart/alternative compliance."""
    if not html_content:
        return ""
    text = re.sub(r"(?is)<(script|style|head).*?>.*?</\1>", "", html_content)
    text = re.sub(r"(?i)<br\s*/?>", "\n", text)
    text = re.sub(r"(?i)</(p|div|li|tr|h[1-6])>", "\n", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = html_lib.unescape(text)
    lines = [ln.strip() for ln in text.splitlines()]
    cleaned = "\n".join(ln for ln in lines if ln)
    return cleaned or "Amaldina • Alisons IMS Notification"


def is_smtp_configured() -> bool:
    """Returns True once minimum SMTP host and sender settings are present in .env."""
    host = (settings.SMTP_HOST or "").strip()
    sender = (settings.SMTP_FROM_EMAIL or settings.SMTP_USER or "").strip()
    return bool(host and sender)


def is_resend_api_capable() -> bool:
    """Returns True when configured SMTP transport targets Resend with a Resend API key."""
    host = (settings.SMTP_HOST or "").strip().lower()
    pw = (settings.SMTP_PASSWORD or "").strip()
    return ("resend.com" in host) and pw.startswith("re_")


def _build_email_message(
    to_email: str,
    subject: str,
    html_body: str,
    plain_body: Optional[str] = None,
    from_email: Optional[str] = None,
    from_name: Optional[str] = None,
    attachment_bytes: Optional[bytes] = None,
    attachment_filename: Optional[str] = None,
) -> EmailMessage:
    eff_from_email = (from_email or settings.SMTP_FROM_EMAIL or settings.SMTP_USER or "").strip()
    eff_from_name = (from_name or settings.SMTP_FROM_NAME or "Amaldina • Alisons IMS").strip()
    domain = eff_from_email.split("@")[-1] if "@" in eff_from_email else "amaldina.com"

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = formataddr((eff_from_name, eff_from_email))
    msg["Reply-To"] = formataddr((eff_from_name, eff_from_email))
    msg["To"] = to_email
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=domain)

    eff_plain = (plain_body or "").strip() or _html_to_plain_text(html_body)
    msg.set_content(eff_plain)
    msg.add_alternative(html_body, subtype="html")

    if attachment_bytes and attachment_filename:
        msg.add_attachment(
            attachment_bytes,
            maintype="application",
            subtype="vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            filename=attachment_filename,
        )
    return msg


def _open_smtp_connection():
    host = settings.SMTP_HOST.strip()
    port = int(settings.SMTP_PORT or 587)
    smtp_user = (settings.SMTP_USER or "").strip() or None
    smtp_password = settings.SMTP_PASSWORD or None
    context = ssl.create_default_context()

    if settings.SMTP_USE_SSL or port == 465:
        server = smtplib.SMTP_SSL(host, port, timeout=20, context=context)
    else:
        server = smtplib.SMTP(host, port, timeout=20)
        if settings.SMTP_USE_TLS:
            server.starttls(context=context)
    if smtp_user and smtp_password:
        server.login(smtp_user, smtp_password)
    return server


def _send_via_resend_api(
    to_email: str,
    subject: str,
    html_body: str,
    plain_body: Optional[str] = None,
    from_email: Optional[str] = None,
    from_name: Optional[str] = None,
    attachment_bytes: Optional[bytes] = None,
    attachment_filename: Optional[str] = None,
) -> Dict[str, Any]:
    api_key = (settings.SMTP_PASSWORD or "").strip()
    eff_from_email = (from_email or settings.SMTP_FROM_EMAIL or settings.SMTP_USER or "").strip()
    eff_from_name = (from_name or settings.SMTP_FROM_NAME or "Amaldina • Alisons IMS").strip()
    eff_plain = (plain_body or "").strip() or _html_to_plain_text(html_body)

    payload: Dict[str, Any] = {
        "from": formataddr((eff_from_name, eff_from_email)),
        "to": [to_email],
        "reply_to": eff_from_email,
        "subject": subject,
        "html": html_body,
        "text": eff_plain,
    }
    if attachment_bytes and attachment_filename:
        payload["attachments"] = [
            {
                "filename": attachment_filename,
                "content": base64.b64encode(attachment_bytes).decode("ascii"),
            }
        ]

    last_err = None
    for attempt in range(2):
        try:
            res = httpx.post(
                "https://api.resend.com/emails",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json=payload,
                timeout=20.0,
            )
            if 200 <= res.status_code < 300:
                data = res.json() if res.content else {}
                msg_id = str(data.get("id") or "")
                return {
                    "provider_message_id": msg_id or None,
                    "relay_response": f"Resend API accepted (id={msg_id})" if msg_id else "Resend API accepted",
                }
            last_err = f"Resend API {res.status_code}: {res.text[:250]}"
            if res.status_code in (429, 500, 502, 503, 504) and attempt == 0:
                time.sleep(1.1)
                continue
            break
        except httpx.RequestError as req_exc:
            last_err = f"Resend network error: {req_exc}"
            if attempt == 0:
                time.sleep(1.1)
                continue
            break
    raise RuntimeError(last_err or "Resend API rejected request")


def map_resend_event(event_name: Optional[str], data: Optional[Dict[str, Any]] = None) -> Tuple[str, str]:
    """Maps Resend last_event / webhook event types into honest delivery statuses + diagnostic text."""
    ev = (event_name or "").strip().lower().replace("email.", "")
    d = data or {}
    if ev == "delivered":
        return "DELIVERED", "Delivered to recipient mail server"
    if ev == "bounced":
        bounce_obj = d.get("bounce") if isinstance(d.get("bounce"), dict) else {}
        detail = (
            bounce_obj.get("message")
            or bounce_obj.get("subType")
            or d.get("reason")
            or "Recipient mail server bounced this message"
        )
        return "BOUNCED", str(detail)[:400]
    if ev == "delivery_delayed":
        return "DELAYED", "Temporarily delayed by recipient mail server; relay retrying"
    if ev == "complained":
        return "COMPLAINED", "Marked as spam/complaint by recipient"
    if ev in ("failed", "canceled"):
        fail_obj = d.get("failed") if isinstance(d.get("failed"), dict) else {}
        detail = fail_obj.get("reason") or d.get("reason") or f"Delivery {ev} at relay"
        return "FAILED", str(detail)[:400]
    if ev in ("sent", "queued", "scheduled", ""):
        return "QUEUED_AT_RELAY", "Accepted by relay; awaiting downstream MX confirmation"
    return "QUEUED_AT_RELAY", f"Relay event: {ev}"


class ResendRestrictedKeyError(RuntimeError):
    """Raised when Resend API key has Send-Only permissions and cannot read delivery status."""


def fetch_resend_email_status(provider_message_id: str) -> Dict[str, Any]:
    """Queries Resend REST API for current delivery status of a dispatched email ID."""
    if not is_resend_api_capable():
        raise RuntimeError("Resend API status lookup requires Resend SMTP_HOST + re_ API key.")
    api_key = (settings.SMTP_PASSWORD or "").strip()
    last_err = None
    for attempt in range(2):
        try:
            res = httpx.get(
                f"https://api.resend.com/emails/{provider_message_id}",
                headers={"Authorization": f"Bearer {api_key}"},
                timeout=15.0,
            )
            if res.status_code < 400:
                data = res.json() if res.content else {}
                d_status, d_detail = map_resend_event(data.get("last_event"), data)
                return {
                    "provider_message_id": provider_message_id,
                    "last_event": data.get("last_event"),
                    "delivery_status": d_status,
                    "delivery_detail": d_detail,
                }
            body_txt = res.text[:250] if res.text else ""
            if res.status_code == 401 or "restricted_api_key" in body_txt.lower() or "only send emails" in body_txt.lower():
                raise ResendRestrictedKeyError(
                    "Resend API key is Send-Only (`restricted_api_key`). Ask your Resend admin to add the webhook `/api/v1/email-center/webhooks/resend` or switch to a Full Access API key."
                )
            last_err = f"Resend status API {res.status_code}: {body_txt}"
            if res.status_code in (429, 500, 502, 503, 504) and attempt == 0:
                time.sleep(1.1)
                continue
            break
        except ResendRestrictedKeyError:
            raise
        except httpx.RequestError as req_exc:
            last_err = f"Resend status network error: {req_exc}"
            if attempt == 0:
                time.sleep(1.1)
                continue
            break
    raise RuntimeError(last_err or "Resend status lookup failed")


def send_email(
    to_email: str,
    subject: str,
    html_body: str,
    plain_body: Optional[str] = None,
    from_email: Optional[str] = None,
    from_name: Optional[str] = None,
    attachment_bytes: Optional[bytes] = None,
    attachment_filename: Optional[str] = None,
) -> None:
    """Generic transactional sender supporting Resend API or SMTP."""
    if not is_smtp_configured():
        raise RuntimeError("SMTP is not configured.")

    if is_resend_api_capable():
        _send_via_resend_api(
            to_email=to_email,
            subject=subject,
            html_body=html_body,
            plain_body=plain_body,
            from_email=from_email,
            from_name=from_name,
            attachment_bytes=attachment_bytes,
            attachment_filename=attachment_filename,
        )
        return

    msg = _build_email_message(
        to_email=to_email,
        subject=subject,
        html_body=html_body,
        plain_body=plain_body,
        from_email=from_email,
        from_name=from_name,
        attachment_bytes=attachment_bytes,
        attachment_filename=attachment_filename,
    )
    server = _open_smtp_connection()
    try:
        server.send_message(msg)
    finally:
        try:
            server.quit()
        except Exception:
            pass


def send_email_batch(
    items: List[Dict[str, Any]],
    throttle_seconds: float = 0.65,
) -> List[Dict[str, Any]]:
    """
    Sends a batch of messages with connection reuse (for SMTP) or Resend HTTPS API,
    spacing sends to stay under 2 req/sec burst limits and recording per-recipient metadata.
    """
    if not items:
        return []
    if not is_smtp_configured():
        now = datetime.now(timezone.utc)
        return [
            {
                "to_email": it["to_email"],
                "to_name": it.get("to_name") or it["to_email"],
                "status": "FAILED",
                "error_message": "SMTP is not configured in backend/.env",
                "provider_message_id": None,
                "relay_response": None,
                "delivery_status": "FAILED",
                "delivery_detail": "SMTP is not configured in backend/.env",
                "sent_at": now,
            }
            for it in items
        ]

    use_resend = is_resend_api_capable()
    results: List[Dict[str, Any]] = []
    server = None

    try:
        if not use_resend:
            server = _open_smtp_connection()

        for idx, it in enumerate(items):
            if idx > 0 and throttle_seconds > 0:
                time.sleep(throttle_seconds)
            try:
                if use_resend:
                    meta = _send_via_resend_api(
                        to_email=it["to_email"],
                        subject=it["subject"],
                        html_body=it["html_body"],
                        plain_body=it.get("plain_body"),
                        from_email=it.get("from_email"),
                        from_name=it.get("from_name"),
                        attachment_bytes=it.get("attachment_bytes"),
                        attachment_filename=it.get("attachment_filename"),
                    )
                    results.append({
                        "to_email": it["to_email"],
                        "to_name": it.get("to_name") or it["to_email"],
                        "status": "SENT",
                        "error_message": None,
                        "provider_message_id": meta.get("provider_message_id"),
                        "relay_response": meta.get("relay_response"),
                        "delivery_status": "QUEUED_AT_RELAY",
                        "delivery_detail": "Accepted by Resend relay; awaiting recipient MX confirmation",
                        "sent_at": datetime.now(timezone.utc),
                    })
                else:
                    msg = _build_email_message(
                        to_email=it["to_email"],
                        subject=it["subject"],
                        html_body=it["html_body"],
                        plain_body=it.get("plain_body"),
                        from_email=it.get("from_email"),
                        from_name=it.get("from_name"),
                        attachment_bytes=it.get("attachment_bytes"),
                        attachment_filename=it.get("attachment_filename"),
                    )
                    try:
                        server.send_message(msg)
                    except smtplib.SMTPServerDisconnected:
                        server = _open_smtp_connection()
                        server.send_message(msg)
                    except smtplib.SMTPResponseException as smtp_exc:
                        if 400 <= smtp_exc.smtp_code < 500:
                            time.sleep(1.0)
                            try:
                                server.noop()
                            except Exception:
                                server = _open_smtp_connection()
                            server.send_message(msg)
                        else:
                            raise
                    msg_id = str(msg.get("Message-ID") or "").strip("<>") or None
                    results.append({
                        "to_email": it["to_email"],
                        "to_name": it.get("to_name") or it["to_email"],
                        "status": "SENT",
                        "error_message": None,
                        "provider_message_id": None,
                        "relay_response": f"SMTP relay accepted (Message-ID={msg_id})" if msg_id else "SMTP relay accepted",
                        "delivery_status": "QUEUED_AT_RELAY",
                        "delivery_detail": "Accepted by SMTP server; downstream inbox delivery is not tracked over raw SMTP",
                        "sent_at": datetime.now(timezone.utc),
                    })
            except Exception as exc:
                results.append({
                    "to_email": it["to_email"],
                    "to_name": it.get("to_name") or it["to_email"],
                    "status": "FAILED",
                    "error_message": str(exc)[:500],
                    "provider_message_id": None,
                    "relay_response": None,
                    "delivery_status": "FAILED",
                    "delivery_detail": str(exc)[:500],
                    "sent_at": datetime.now(timezone.utc),
                })
    except Exception as conn_exc:
        now = datetime.now(timezone.utc)
        for it in items[len(results):]:
            results.append({
                "to_email": it["to_email"],
                "to_name": it.get("to_name") or it["to_email"],
                "status": "FAILED",
                "error_message": str(conn_exc)[:500],
                "provider_message_id": None,
                "relay_response": None,
                "delivery_status": "FAILED",
                "delivery_detail": str(conn_exc)[:500],
                "sent_at": now,
            })
    finally:
        if server is not None:
            try:
                server.quit()
            except Exception:
                pass
    return results


def send_temp_password_email(
    to_email: str,
    full_name: str,
    username: str,
    temp_password: str,
    expires_minutes: int = 15,
) -> None:
    """
    Sends a 15-minute single-use temporary password email using configured SMTP settings.
    Raises RuntimeError when SMTP is not yet configured.
    """
    if not is_smtp_configured():
        raise RuntimeError("SMTP is not configured.")

    from_email = (settings.SMTP_FROM_EMAIL or settings.SMTP_USER or "").strip()
    from_name = (settings.SMTP_FROM_NAME or "Amaldina • Alisons IMS").strip()
    portal_url = (settings.FRONTEND_URL or "https://inventory.amaldina.com").strip().rstrip("/")

    plain_body = (
        f"Hello {full_name},\n\n"
        f"A temporary password reset was requested for your Amaldina • Alisons IMS account ({username}).\n\n"
        f"Temporary Password: {temp_password}\n"
        f"Valid For: {expires_minutes} minutes (single-use)\n"
        f"Portal URL: {portal_url}\n\n"
        f"If you did not request this reset, you can ignore this email — your existing password has not been changed "
        f"and this temporary password will expire automatically after {expires_minutes} minutes.\n"
    )
    html_body = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Temporary Password Reset</title>
</head>
<body style="margin:0;padding:16px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:520px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:14px;background:#ffffff;">
    <h2 style="margin:0 0 8px 0;font-size:18px;color:#312e81;">Amaldina • Alisons IMS</h2>
    <p style="margin:0 0 16px 0;font-size:13px;color:#475569;">Temporary Password Reset</p>
    <p style="font-size:14px;line-height:1.5;">Hello <strong>{html_lib.escape(full_name)}</strong>,</p>
    <p style="font-size:14px;line-height:1.5;">
      A temporary password was requested for your account (<code>{html_lib.escape(username)}</code>). Use the password below within
      <strong>{expires_minutes} minutes</strong> to sign in (single-use):
    </p>
    <div style="margin:18px 0;padding:14px 18px;background:#eef2ff;border:1px solid #c7d2fe;border-radius:10px;font-family:monospace;font-size:18px;font-weight:700;letter-spacing:0.08em;color:#1e1b4b;text-align:center;">
      {html_lib.escape(temp_password)}
    </div>
    <p style="font-size:13px;color:#475569;">
      Portal: <a href="{portal_url}" style="color:#4f46e5;">{portal_url}</a>
    </p>
    <p style="font-size:12px;color:#64748b;margin-top:20px;border-top:1px solid #e2e8f0;padding-top:12px;">
      Did not request this? Ignore this email — your current password remains unchanged unless this temporary password is used within {expires_minutes} minutes.
    </p>
  </div>
</body>
</html>"""

    send_email(
        to_email=to_email,
        subject="Amaldina • Alisons IMS — Temporary Password (Valid 15 Minutes)",
        html_body=html_body,
        plain_body=plain_body,
        from_email=from_email,
        from_name=from_name,
    )
