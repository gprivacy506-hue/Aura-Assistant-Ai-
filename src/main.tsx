import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { queryMediaPermissions } from './utils/mediaPermissions';

// Read-only permission status check on startup (never calls getUserMedia without a user tap)
void queryMediaPermissions();

createRoot(document.getElementById('root')!).render(<App />);
