import { StrictMode } from 'react'
import './theme/typography.scss'
import { createRoot } from 'react-dom/client'
import MusicProvider from './theme/MusicProvider'
import App from './studio/App'
import Opening from './opening/Opening'
import CollectionProvider from './collection/store/Collection'
import './studio/Studio.scss'
import './studio/Console.scss'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Opening />
    <MusicProvider>
      <CollectionProvider>
        <App />
      </CollectionProvider>
    </MusicProvider>
  </StrictMode>,
)
