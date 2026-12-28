import re
import html as html_lib
import smtplib
import ssl
from typing import Optional
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid
from app.core.config import settings


def _html_to_plain_text(html_content: str) -> str:
    """Converts HTML email body to clean readable plain text for multipart/alternative spam compliance."""
    if not html_content:
        return ""
    text = re.sub(r"(?is)<(script|style).*?>.*?</\1>", "", html_content)
    text = re.sub(r"(?i)<br\s*/?>", "\n", text)
    text = re.sub(r"(?i)</(p|div|li|tr|h[1-6])>", "\n", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = html_lib.unescape(text)
    lines = [ln.strip() for ln in text.splitlines()]
    cleaned = "\n".join(ln for ln in lines if ln)
    return cleaned or "Amaldina • Alisons WMS Notification"


def is_smtp_configured() -> bool:
    """Returns True once minimum SMTP host and sender settings are present in .env."""
    host = (settings.SMTP_HOST or "").strip()
    sender = (settings.SMTP_FROM_EMAIL or settings.SMTP_USER or "").strip()
    return bool(host and sender)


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
    """Generic transactional SMTP sender supporting custom sender identity and optional attachment."""
    if not is_smtp_configured():
        raise RuntimeError("SMTP is not configured.")

    eff_from_email = (from_email or settings.SMTP_FROM_EMAIL or settings.SMTP_USER or "").strip()
    eff_from_name = (from_name or settings.SMTP_FROM_NAME or "Amaldina • Alisons WMS").strip()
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

    host = settings.SMTP_HOST.strip()
    port = int(settings.SMTP_PORT or 587)
    smtp_user = (settings.SMTP_USER or "").strip() or None
    smtp_password = settings.SMTP_PASSWORD or None
    context = ssl.create_default_context()

    if settings.SMTP_USE_SSL or port == 465:
        with smtplib.SMTP_SSL(host, port, timeout=15, context=context) as server:
            if smtp_user and smtp_password:
                server.login(smtp_user, smtp_password)
            server.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=15) as server:
            if settings.SMTP_USE_TLS:
                server.starttls(context=context)
            if smtp_user and smtp_password:
                server.login(smtp_user, smtp_password)
            server.send_message(msg)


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
    from_name = (settings.SMTP_FROM_NAME or "Amaldina • Alisons WMS").strip()
    portal_url = (settings.FRONTEND_URL or "https://inventory.amaldina.com").strip().rstrip("/")

    domain = from_email.split("@")[-1] if "@" in from_email else "amaldina.com"
    msg = EmailMessage()
    msg["Subject"] = "Amaldina • Alisons WMS — Temporary Password (Valid 15 Minutes)"
    msg["From"] = formataddr((from_name, from_email))
    msg["Reply-To"] = formataddr((from_name, from_email))
    msg["To"] = to_email
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=domain)

    plain_body = (
        f"Hello {full_name},\n\n"
        f"A temporary password reset was requested for your Amaldina • Alisons WMS account ({username}).\n\n"
        f"Temporary Password: {temp_password}\n"
        f"Valid For: {expires_minutes} minutes (single-use)\n"
        f"Portal URL: {portal_url}\n\n"
        f"If you did not request this reset, you can ignore this email — your existing password has not been changed "
        f"and this temporary password will expire automatically after {expires_minutes} minutes.\n"
    )
    html_body = f"""
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 14px;">
      <h2 style="margin: 0 0 8px 0; font-size: 18px; color: #312e81;">Amaldina • Alisons WMS</h2>
      <p style="margin: 0 0 16px 0; font-size: 13px; color: #475569;">Temporary Password Reset</p>
      <p style="font-size: 14px; line-height: 1.5;">Hello <strong>{full_name}</strong>,</p>
      <p style="font-size: 14px; line-height: 1.5;">
        A temporary password was requested for your account (<code>{username}</code>). Use the password below within
        <strong>{expires_minutes} minutes</strong> to sign in (single-use):
      </p>
      <div style="margin: 18px 0; padding: 14px 18px; background: #eef2ff; border: 1px solid #c7d2fe; border-radius: 10px; font-family: monospace; font-size: 18px; font-weight: 700; letter-spacing: 0.08em; color: #1e1b4b; text-align: center;">
        {temp_password}
      </div>
      <p style="font-size: 13px; color: #475569;">
        Portal: <a href="{portal_url}" style="color: #4f46e5;">{portal_url}</a>
      </p>
      <p style="font-size: 12px; color: #64748b; margin-top: 20px; border-top: 1px solid #e2e8f0; padding-top: 12px;">
        Did not request this? Ignore this email — your current password remains unchanged unless this temporary password is used within {expires_minutes} minutes.
      </p>
    </div>
    """

    msg.set_content(plain_body)
    msg.add_alternative(html_body, subtype="html")

    host = settings.SMTP_HOST.strip()
    port = int(settings.SMTP_PORT or 587)
    smtp_user = (settings.SMTP_USER or "").strip() or None
    smtp_password = settings.SMTP_PASSWORD or None
    context = ssl.create_default_context()

    if settings.SMTP_USE_SSL or port == 465:
        with smtplib.SMTP_SSL(host, port, timeout=12, context=context) as server:
            if smtp_user and smtp_password:
                server.login(smtp_user, smtp_password)
            server.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=12) as server:
            if settings.SMTP_USE_TLS:
                server.starttls(context=context)
            if smtp_user and smtp_password:
                server.login(smtp_user, smtp_password)
            server.send_message(msg)
