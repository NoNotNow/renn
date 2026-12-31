import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'
import { setupClearCacheCommand } from './utils/clearCache'
import { installPreventTrackpadSwipeNavigation } from './input/preventSwipeNavigation'
import { installStaleBundleRecovery } from './utils/staleBundleRecovery'

// Must run before the first lazy import: a tab left on a previous deploy names
// chunks that the current deploy replaced, and one reload fixes it.
installStaleBundleRecovery()

// Setup debugging utilities
setupClearCacheCommand()
installPreventTrackpadSwipeNavigation()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
