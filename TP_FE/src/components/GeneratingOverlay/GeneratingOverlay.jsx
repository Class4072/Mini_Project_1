import { useEffect, useId, useRef, useState } from "react";
import Button from "../Button/Button";
import SparkleIcon from "../icons/SparkleIcon";
import {
  DEFAULT_GENERATING_HINT,
  DEFAULT_GENERATING_STAGES,
  DEFAULT_GENERATING_TITLE,
  formatElapsed,
} from "./generatingStages";
import styles from "./GeneratingOverlay.module.css";

function stageTextAt(stages, elapsedSec) {
  let text = stages[0]?.text ?? "";
  for (const stage of stages) {
    if (stage.atSec <= elapsedSec) text = stage.text;
  }
  return text;
}

// 일정 생성처럼 오래 걸리는 요청을 기다리는 동안 덮는 화면.
// position 이 지정된 가장 가까운 부모 영역을 꽉 채운다 (덮을 범위는 쓰는 쪽이 정하고, 덮인 영역은 쓰는 쪽에서 inert).
// 열릴 때마다 지난 시간을 0초부터 센다. 진행률(%)은 알 수 없어 보여주지 않는다.
// onCancel 이 있으면 [취소] 버튼을 두고 열릴 때 포커스를 준다. Esc 로는 취소하지 않는다(실수로 끊지 않게).
export default function GeneratingOverlay({
  open,
  title = DEFAULT_GENERATING_TITLE,
  stages = DEFAULT_GENERATING_STAGES,
  hint = DEFAULT_GENERATING_HINT,
  onCancel,
  cancelLabel = "취소",
}) {
  if (!open) return null;
  return (
    <OverlayContent
      title={title}
      stages={stages}
      hint={hint}
      onCancel={onCancel}
      cancelLabel={cancelLabel}
    />
  );
}

// 열릴 때마다 새로 마운트되어 지난 시간이 0초부터 시작한다.
function OverlayContent({ title, stages, hint, onCancel, cancelLabel }) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const dialogRef = useRef(null);
  const cancelRef = useRef(null);
  const titleId = useId();
  const stageId = useId();

  useEffect(() => {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    (cancelRef.current ?? dialogRef.current)?.focus();
  }, []);

  return (
    <div className={styles.overlay}>
      <div
        ref={dialogRef}
        className={styles.card}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={stageId}
        tabIndex={-1}
      >
        <span className={styles.iconWrap} aria-hidden="true">
          <SparkleIcon size={28} />
        </span>
        <h2 id={titleId} className={styles.title}>
          {title}
        </h2>
        {/* 단계 문구만 읽어 준다. 지난 시간은 매초 읽히지 않게 live 영역 밖에 둔다. */}
        <p id={stageId} className={styles.stage} aria-live="polite">
          {stageTextAt(stages, elapsedSec)}
        </p>
        <p className={styles.elapsed}>
          지난 시간 <span className={styles.elapsedValue}>{formatElapsed(elapsedSec)}</span>
        </p>
        {hint && <p className={styles.hint}>{hint}</p>}
        {onCancel && (
          <Button ref={cancelRef} variant="secondary" className={styles.cancel} onClick={onCancel}>
            {cancelLabel}
          </Button>
        )}
      </div>
    </div>
  );
}
