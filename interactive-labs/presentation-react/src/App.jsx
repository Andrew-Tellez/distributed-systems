import { useSlides } from './hooks/useSlides'
import Nav from './components/Nav'
import SlideShell from './components/SlideShell'
import TitleSlide from './slides/TitleSlide'
import PartialFailuresSlide from './slides/PartialFailuresSlide'
import UnreliableNetworksSlide from './slides/UnreliableNetworksSlide'
import UnreliableClocksSlide from './slides/UnreliableClocksSlide'
import ProcessPausesSlide from './slides/ProcessPausesSlide'
import QuorumSlide from './slides/QuorumSlide'
import LintsSlide from './slides/LintsSlide'
import './App.css'

const SLIDES = [
  { id: 'title', Component: TitleSlide },
  { id: 'partial-failures', Component: PartialFailuresSlide },
  { id: 'unreliable-networks', Component: UnreliableNetworksSlide },
  { id: 'unreliable-clocks', Component: UnreliableClocksSlide },
  { id: 'process-pauses', Component: ProcessPausesSlide },
  { id: 'quorum', Component: QuorumSlide },
  { id: 'lints', Component: LintsSlide },
]

function App() {
  const { current, direction, goTo, next, prev, total } = useSlides(SLIDES.length)

  return (
    <div className="app">
      <Nav
        current={current}
        total={total}
        onGoTo={goTo}
        onNext={next}
        onPrev={prev}
      />

      {SLIDES.map(({ id, Component }, index) => (
        <SlideShell
          key={id}
          isActive={index === current}
          direction={direction}
        >
          <Component isActive={index === current} />
        </SlideShell>
      ))}
    </div>
  )
}

export default App
