// Blob 을 파일로 저장한다: 임시 <a download> 를 눌러 브라우저 다운로드를 띄우고 object URL 을 해제한다.
// 클릭 직후 바로 해제하면 일부 브라우저(Firefox 구버전)가 다운로드를 놓쳐 다음 틱에 해제한다.
export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
