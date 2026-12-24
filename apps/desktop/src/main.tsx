import { StrictMode } from 'react'
import './typography.css'
import { createRoot } from 'react-dom/client'
import MusicProvider from './MusicProvider'
import App from './App'
import Curtain from './Curtain'
import CollectionProvider from './collection/Collection'
import './styles.css'
import './piano/console.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Curtain />
    <MusicProvider>
      <CollectionProvider>
        <App />
      </CollectionProvider>
    </MusicProvider>
  </StrictMode>,
)
