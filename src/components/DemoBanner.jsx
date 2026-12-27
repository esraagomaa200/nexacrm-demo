import React from "react";
import { resetDemoData } from "../lib/demoBackend";

export default function DemoBanner() {
  function handleReset() {
    const ok = window.confirm(
      "Reset all demo data (products, customers, orders, users) back to the original sample?"
    );
    if (!ok) return;
    resetDemoData();
    window.location.reload();
  }

  return (
    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-[#17153a] text-white text-xs px-4 py-2 text-center">
      <span className="inline-flex items-center gap-1.5 font-bold tracking-wide uppercase">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
        Static demo
      </span>
      <span className="text-white/75">
        Sample data from the original SQLite database &mdash; changes are saved in your browser only.
      </span>
      <button
        type="button"
        onClick={handleReset}
        className="font-semibold underline underline-offset-2 text-white/90 hover:text-white"
      >
        Reset data
      </button>
    </div>
  );
}
