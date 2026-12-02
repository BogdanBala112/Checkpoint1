import { AsciiStream } from "../react-bits/AsciiStream";
import GhostType from "../react-bits/GhostType";

export default function HeroSection() {
  return (
    <section
      style={{
        position: "relative",
        width: "100%",
        height: "100svh",
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "flex-start",
      }}
    >
      {/* Full-screen ASCII stream background */}
      <AsciiStream
        shape="funnel"
        colors={["#5227FF", "#FF9FFC"]}
        backgroundColor="#07070f"
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
        }}
      />

      {/* Overlay content — lives in the dark space above the stream */}
      <div
        style={{
          position: "relative",
          zIndex: 10,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          paddingTop: "clamp(48px, 10vh, 96px)",
          paddingLeft: "8vw",
          gap: 16,
          pointerEvents: "none",
          alignSelf: "stretch",
        }}
      >
        {/* Animated title */}
        <GhostType
          as="h1"
          text="Find any information"
          completions={[" in your documents.", " from your data.", " with a single query."]}
          accentColor="#a78bfa"
          typeSpeed={42}
          streamBy="word"
          loop
          hint={false}
          style={{
            fontSize: "clamp(32px, 5vw, 64px)",
            fontWeight: 700,
            letterSpacing: "-0.03em",
            lineHeight: 1.1,
            color: "#ffffff",
            margin: 0,
            pointerEvents: "auto",
          }}
        />

      </div>

      {/* Scroll hint */}
      <div
        style={{
          position: "absolute",
          bottom: 32,
          left: "50%",
          transform: "translateX(-50%)",
          zIndex: 10,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 8,
          color: "rgba(255,255,255,0.3)",
          fontSize: 12,
          letterSpacing: "0.1em",
          textTransform: "uppercase",
        }}
      >
        <span>Scroll to explore</span>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M8 3v10M4 9l4 4 4-4" />
        </svg>
      </div>
    </section>
  );
}
