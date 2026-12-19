import { useEffect, useRef } from "react";
import "./winter.css";

const bulbs = ["#ffc460", "#fa7365", "#6bdfac", "#ffe2a0", "#78baff"];

export default function WinterDecor() {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let width, height, flakes, frame, last = 0;
    function draw(now) {
      if (now - last >= 32 || !last) {
        last = now;
        const seconds = now / 1000;
        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = "#ecfaff";
        for (const f of flakes) {
          const x = f.x + 10 * Math.sin(seconds * 0.7 + f.phase);
          const y = (f.y + seconds * f.speed) % (height + 6) - 3;
          ctx.globalAlpha = 0.48 + 0.3 * Math.sin(seconds + f.phase);
          ctx.beginPath();
          ctx.arc(x, y, f.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (!reduced.matches && !document.hidden) frame = requestAnimationFrame(draw);
    }
    function reset() {
      cancelAnimationFrame(frame);
      if (document.hidden) return;
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = width * scale;
      canvas.height = height * scale;
      ctx.scale(scale, scale);
      flakes = Array.from({ length: Math.min(500, width * height / 2000) }, () => ({
        x: Math.random() * width, y: Math.random() * height,
        speed: 35 + Math.random() * 50, radius: 0.5 + Math.random() ** 3 * 1.35,
        phase: Math.random() * Math.PI * 2,
      }));
      last = 0;
      draw(0);
    }
    reset();
    window.addEventListener("resize", reset);
    document.addEventListener("visibilitychange", reset);
    reduced.addEventListener("change", reset);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", reset);
      document.removeEventListener("visibilitychange", reset);
      reduced.removeEventListener("change", reset);
    };
  }, []);

  return (
    <>
      <canvas ref={ref} aria-hidden="true" className="winter-snow" />
      <svg className="winter-lights" aria-hidden="true" width="100%" height="64">
        <defs>
          <pattern id="winter-wire" width="400" height="64" patternUnits="userSpaceOnUse">
            <path d="M0 9 Q100 59 200 9 Q300 59 400 9" fill="none" stroke="#091614" strokeWidth="2.5" />
            {Array.from({ length: 16 }, (_, i) => {
              const x = 12.5 + 25 * i;
              const u = (x % 200) / 200;
              return (
                <g key={i} transform={`translate(${x} ${9 + 100 * u * (1-u)}) rotate(${16 * Math.cos(i * 1.7)})`}>
                  <rect x="-2" width="4" height="7" fill="#091614" />
                  <g className="winter-bulb" style={{ color: bulbs[i % bulbs.length], animationDelay: `-${i * 1.17}s` }}>
                    <rect x="-3.3" y="5" width="6.6" height="10" rx="3.3" fill="currentColor" />
                    <circle cx="-0.6" cy="8" r="1.3" fill="#fff8df" />
                  </g>
                </g>
              );
            })}
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#winter-wire)" />
      </svg>
    </>
  );
}
