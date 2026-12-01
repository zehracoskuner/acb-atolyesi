import "../styles/ui.css"
export default function Footer({ style }) {
  return (
    <div className="styles.footer" style={{
    textAlign: "center",
    marginTop: "32px",
    color: "#64748b",
    fontSize: "14px",
    alignItems: "end",
    ...style,
    }}>
      © 2025 <strong>ACB-Atölyesi</strong> — Topluluğa açık, yeni başlayanlara dost.
    </div>
  );
}
