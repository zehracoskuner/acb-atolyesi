import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
//import "../styles/Dashboard.css";
import styles from '../App.module.css';
import Footer from "../components/Footer";

import { API_BASE } from "../lib/apiBase";
import { refreshSession, useSession } from "../lib/session";

const Dashboard = () => {
  const navigate = useNavigate();
  const { user, status } = useSession();

  useEffect(() => {
    if (status === "guest") navigate("/login");
    if (user?.experienceLevel) navigate("/yazma");
  }, [navigate, status, user?.experienceLevel]);


  const handleChoice = async (choice) => {
    if (!user) return;
    try {
      const response = await fetch(`${API_BASE}/set-experience`, {
      method: "POST",
        credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: user._id, experienceLevel: choice }),
});


      if (response.ok) {
        await refreshSession({ force: true });
        navigate("/yazma");
      } else {
        console.error("Seviye güncellenemedi");
      }
    } catch (error) {
      console.error("Hata:", error);
    }
  };

  return (
    <div className={styles.authPage}>
      <div className={styles.container}>
        <h2 className="welcome-title">Hoş geldin! ✨</h2>
        <p className="welcome-question">Yazı yolculuğunda neredesin?</p>
        <br />

        <div className="choice-buttons">
          <button className={styles.button} onClick={() => handleChoice("no-experience")}>
            Daha önce hiç yazmadım
          </button>
          <br />
          <br />
          <button className={styles.button} onClick={() => handleChoice("some-experience")}>
            Yazı deneyimim var
          </button>
          <br />
          <br />
          <button className={styles.button} onClick={() => handleChoice("advanced")}>
            Düzenli yazıyorum
          </button>
          <br />
          <br />
          <button className={styles.button} onClick={() => handleChoice("professional")}>
            Profesyonel yazarlık yapıyorum
          </button>
        </div>
             
      </div>
      <Footer />
    </div>
    
  );
};

export default Dashboard;
