// 순서 변경 손잡이: 점 6개 (2열 × 3행)
export default function GripIcon({ size = 16, ...props }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      {...props}
    >
      {[6, 12, 18].map((cy) => (
        <g key={cy}>
          <circle cx="9" cy={cy} r="1.6" />
          <circle cx="15" cy={cy} r="1.6" />
        </g>
      ))}
    </svg>
  );
}
