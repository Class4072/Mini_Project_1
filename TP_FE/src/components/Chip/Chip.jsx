import styles from "./Chip.module.css";
import { preventMouseFocus } from "../../utils/preventMouseFocus";

export default function Chip({ icon, className, children, ...props }) {
  return (
    <button
      type="button"
      onMouseDown={preventMouseFocus}
      className={[styles.chip, className].filter(Boolean).join(" ")}
      {...props}
    >
      <span>{children}</span>
      {icon && <span className={styles.icon}>{icon}</span>}
    </button>
  );
}
