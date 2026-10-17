import { Hero } from './components/Hero'
import { Roles } from './components/Roles'
import { Projects } from './components/Projects'
import { Footer } from './components/Footer'

function App() {
  return (
    <div className="min-h-screen bg-gray-950 text-gray-300">
      <Hero />
      <Roles />
      <Projects />
      <Footer />
    </div>
  )
}

export default App
