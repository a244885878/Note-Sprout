import { createRoot } from 'react-dom/client'
import MusicProvider from '../MusicProvider'
import Converter from './Converter'

createRoot(document.getElementById('converter')!).render(
  <MusicProvider>
    <Converter />
  </MusicProvider>,
)
