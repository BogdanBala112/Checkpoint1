import HeroSection from "./components/sections/HeroSection";
import PipelineSection from "./components/sections/PipelineSection";

function App() {
  return (
    <main style={{ width: "100%", overflowX: "hidden" }}>
      <HeroSection />
      <PipelineSection />
    </main>
  );
}

export default App;
