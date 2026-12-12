import styles from "./Notice.module.css";

// 화면 가운데 안내 카드 (준비 중·로그인 안내·빈 목록·오류 등). busy 면 role="status".
export default function Notice({ title, description, children, busy = false }) {
  return (
    <div className={styles.notice} role={busy ? "status" : undefined}>
      <h2 className={styles.title}>{title}</h2>
      {description && <p className={styles.description}>{description}</p>}
      {children && <div className={styles.actions}>{children}</div>}
    </div>
  );
}
