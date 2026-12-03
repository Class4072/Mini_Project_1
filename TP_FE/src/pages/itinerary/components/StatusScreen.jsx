import styles from "./StatusScreen.module.css";

// 지도 대신 보여주는 상태 화면 (로딩·오류·없는 일정·생성 실패).
export default function StatusScreen({ title, description, children, busy = false }) {
  return (
    <main className={styles.screen}>
      <div className={styles.card} role={busy ? "status" : undefined}>
        <span className={styles.logo}>TP</span>
        <h1 className={styles.title}>{title}</h1>
        {description && <p className={styles.description}>{description}</p>}
        {children && <div className={styles.actions}>{children}</div>}
      </div>
    </main>
  );
}
