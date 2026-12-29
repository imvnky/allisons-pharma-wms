import React, { useState, useEffect } from "react";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { LanguageProvider, useLanguage } from "./context/LanguageContext";
import { DialogProvider } from "./context/DialogContext";
import Navbar from "./components/Navbar";
import LoginPage from "./pages/LoginPage";
import ChangePasswordModal from "./components/ChangePasswordModal";

// Pages
import HomeLauncherPage from "./pages/HomeLauncherPage";
import DashboardPage from "./pages/DashboardPage";
import StockCountingPage from "./pages/StockCountingPage";
import ReconciliationPage from "./pages/ReconciliationPage";
import ShipmentsTransfersPage from "./pages/ShipmentsTransfersPage";
import AlertsPage from "./pages/AlertsPage";
import HQMasterPage from "./pages/HQMasterPage";
import RolesManagerPage from "./pages/RolesManagerPage";
import LookupsManagerPage from "./pages/LookupsManagerPage";
import ApiLogsPage from "./pages/ApiLogsPage";
import ProductsPage from "./pages/ProductsPage";
import MonthlyInventoryPage from "./pages/MonthlyInventoryPage";
import OpeningStockSetupPage from "./pages/OpeningStockSetupPage";
import ReportsPage from "./pages/ReportsPage";
import EmailConfigPage from "./pages/EmailConfigPage";

function MainApp() {
  const [currentView, setCurrentView] = useState("home");
  const { user, loading } = useAuth();
  const { language } = useLanguage();
  const isCountingStaffOnly = ["CARTON_STAFF", "LOOSE_STAFF", "DISPLAY_STAFF"].includes(user?.role?.code);

  useEffect(() => {
    if (!user) {
      setCurrentView("home");
      return;
    }
    setCurrentView(isCountingStaffOnly ? "counting" : "home");
  }, [user?.id, isCountingStaffOnly]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-slate-800 text-xs">
        <div className="space-y-4 text-center">
          <div className="w-20 h-20 rounded-2xl overflow-hidden shadow-md mx-auto flex items-center justify-center">
            <img src="/app-logo.png" alt="Amaldina Logo" className="w-full h-full object-contain animate-pulse" />
          </div>
          <div className="w-7 h-7 border-3 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto shadow-xs"></div>
          <div className="text-slate-600 font-semibold tracking-wide">
            {language === "pt"
              ? "A ligar ao Portal Amaldina • Alisons IMS..."
              : "Connecting to Amaldina • Alisons IMS Portal..."}
          </div>
        </div>
      </div>
    );
  }

  // Not authenticated: render Login Portal
  if (!user) {
    return <LoginPage />;
  }

  // Enforce mandatory password change before mounting any operational view or background fetch
  if (user.must_change_password) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4">
        <ChangePasswordModal isOpen={true} forced={true} />
      </div>
    );
  }

  function renderView() {
    switch (currentView) {
      case "home":
        return isCountingStaffOnly ? <StockCountingPage /> : <HomeLauncherPage setCurrentView={setCurrentView} />;
      case "dashboard":
        return isCountingStaffOnly ? <StockCountingPage /> : <DashboardPage setCurrentView={setCurrentView} />;
      case "counting":
        return <StockCountingPage />;
      case "reconciliation":
        return <ReconciliationPage />;
      case "monthly_inventory":
        return <MonthlyInventoryPage />;
      case "reports":
        return <ReportsPage />;
      case "opening_stock":
        return <OpeningStockSetupPage />;
      case "shipments":
        return <ShipmentsTransfersPage />;
      case "products":
        return <ProductsPage />;
      case "alerts":
        return <AlertsPage />;
      case "hq":
        return <HQMasterPage />;
      case "roles":
        return <RolesManagerPage />;
      case "lookups":
        return <LookupsManagerPage />;
      case "email_config":
        return <EmailConfigPage />;
      case "logs":
        return <ApiLogsPage />;
      default:
        return isCountingStaffOnly ? <StockCountingPage /> : <HomeLauncherPage setCurrentView={setCurrentView} />;
    }
  }

  return (
    <div key={user.id} className="h-[100dvh] lg:h-screen flex flex-col bg-[#FAF8FF] text-[#1A1B23] font-sans antialiased overflow-hidden">
      <Navbar
        currentView={currentView}
        setCurrentView={setCurrentView}
      />
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <main className="flex-1 flex flex-col min-h-0 overflow-y-auto lg:overflow-hidden">
          {renderView()}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <LanguageProvider>
      <DialogProvider>
        <AuthProvider>
          <MainApp />
        </AuthProvider>
      </DialogProvider>
    </LanguageProvider>
  );
}
