import React from "react";

export function Logo({ size = 36 }) {
  const dot = Math.max(4, Math.round(size * 0.16));
  return (
    <span
      className="logo-mark"
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.58),
        borderRadius: Math.round(size * 0.3),
      }}
    >
      H
      <i style={{ width: dot, height: dot, top: Math.round(size * 0.2), right: Math.round(size * 0.2) }} />
    </span>
  );
}

export default function Brand({ small = false, subtitle = false }) {
  return (
    <span className={`brand ${small ? "brand-sm" : ""}`}>
      <Logo size={small ? 32 : 36} />
      <span className="brand-text">
        Habitus
        {subtitle ? <small>Life Tracker</small> : null}
      </span>
    </span>
  );
}
