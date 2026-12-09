"use client";
import { useState } from "react";
import Sidebar from "./_components/Sidebar";
import { SessionProvider } from "next-auth/react";
import { NotificationBell } from "./notifications/_components/NotificationBell";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <SessionProvider>
      {/* Latar body (arang hangat #141210 + dot grid putih 5% + grain +
          2 bidang cahaya hangat redup) sudah diatur di globals.css — div
          ini transparan supaya tekstur itu terlihat. */}
      <div className="flex min-h-dvh overflow-x-hidden">
        <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        {/* A-001: kolom konten flex supaya halaman POS (flex-1 min-h-0)
            mengisi sisa viewport, bukan 100dvh di dalam main yang sudah
            punya padding + topbar mobile — sebelumnya total tinggi
            selalu melebihi layar dan muncul scroll ganda. */}
        <div className="flex-1 w-full md:ml-64 transition-all duration-300 flex flex-col min-h-0">
          {/* Topbar mobile */}
          <div className="md:hidden flex items-center justify-between p-4">
            <button
              className="glass-card p-2 rounded-lg shadow-md border border-white/30"
              onClick={() => setSidebarOpen(true)}
              aria-label="Buka menu"
            >
              <svg width="28" height="28" fill="none" viewBox="0 0 24 24">
                <rect y="5" width="24" height="2" rx="1" fill="#E5484D" />
                <rect y="11" width="24" height="2" rx="1" fill="#E5484D" />
                <rect y="17" width="24" height="2" rx="1" fill="#E5484D" />
              </svg>
            </button>
            <NotificationBell />
          </div>
          <main className="p-4 md:p-6 lg:p-8 max-w-full flex-1 min-h-0 flex flex-col">{children}</main>
        </div>
      </div>
    </SessionProvider>
  );
}