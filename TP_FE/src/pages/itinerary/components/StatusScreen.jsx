import styles from "./StatusScreen.module.css";

// 지도 대신 보여주는 상태 화면 (로딩·오류·없는 일정·생성 실패).
// 기본은 일정 화면 최소 너비(1024px, FRONTEND.md 1장)를 지킨다. fluid 면 최소 너비 없이 좁은 화면에 맞춘다(공유 화면).
export default function StatusScreen({
  title,
  description,
  children,
  busy = false,
  fluid = false,
}) {
  return (
    <main className={fluid ? `${styles.screen} ${styles.fluid}` : styles.screen}>
      <div className={styles.card} role={busy ? "status" : undefined}>
        <span className={styles.logo}>TP</span>
        <h1 className={styles.title}>{title}</h1>
        {description && <p className={styles.description}>{description}</p>}
        {children && <div className={styles.actions}>{children}</div>}
      </div>
    </main>
  );
}
