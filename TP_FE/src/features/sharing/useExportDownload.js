import { useCallback, useEffect, useRef, useState } from "react";
import { logger } from "../../utils/logger";
import { downloadExport } from "./shareApi";
import { saveBlob } from "./saveBlob";

const INITIAL = {
  excel: { status: "idle", error: null },
  pdf: { status: "idle", error: null },
};

// 엑셀·PDF 받기. 형식별로 status: 'idle' | 'loading' | 'error' 를 따로 둔다 (엑셀 받는 중에도 PDF 버튼은 쓸 수 있다).
// 성공하면 임시 <a download> 로 저장하고 idle 로 돌아간다. 같은 형식을 받는 중이면 다시 누른 것은 무시한다.
// scheduleId 가 없으면 아무것도 하지 않는다.
export function useExportDownload(scheduleId) {
  const [state, setState] = useState(INITIAL);
  const mountedRef = useRef(true);
  const loadingRef = useRef({ excel: false, pdf: false });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const setFormat = (format, value) => {
    if (mountedRef.current) setState((prev) => ({ ...prev, [format]: value }));
  };

  const download = useCallback(
    async (format) => {
      if (scheduleId === null || scheduleId === undefined || scheduleId === "") return;
      if (loadingRef.current[format]) return;
      loadingRef.current[format] = true;
      setFormat(format, { status: "loading", error: null });
      try {
        const { blob, filename } = await downloadExport(scheduleId, format);
        saveBlob(blob, filename);
        setFormat(format, { status: "idle", error: null });
      } catch (error) {
        logger.error(`[내보내기] ${format} 받기 실패`, error);
        setFormat(format, { status: "error", error });
      } finally {
        loadingRef.current[format] = false;
      }
    },
    [scheduleId],
  );

  const clearError = useCallback((format) => {
    setState((prev) =>
      prev[format]?.status === "error"
        ? { ...prev, [format]: { status: "idle", error: null } }
        : prev,
    );
  }, []);

  return { excel: state.excel, pdf: state.pdf, download, clearError };
}
