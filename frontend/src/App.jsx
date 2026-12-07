import {
  createBrowserRouter,
  createRoutesFromElements,
  Navigate,
  Outlet,
  Route,
  RouterProvider,
} from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import Home from './pages/Home.jsx';
import JournalEntry from './pages/JournalEntry.jsx';
import NewEntry from './pages/NewEntry.jsx';
// AI source: OpenAI Codex, prompted by Mario Scotto.
// Generated contribution: Recently Deleted import and protected route.
// Request context: Recently Deleted with automatic permanent deletion after 30 days.
// Implementation prompt: "Sounds good. Could you go ahead and do that for me, please?"
import RecentlyDeleted from './pages/RecentlyDeleted.jsx';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';

// A data router provides navigation blocking, including browser Back/Forward.
const router = createBrowserRouter(
  createRoutesFromElements(
    <Route
      element={
        <AuthProvider>
          <Outlet />
        </AuthProvider>
      }
    >
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <Home />
          </ProtectedRoute>
        }
      />
      <Route
        path="/entries/new"
        element={
          <ProtectedRoute>
            <NewEntry />
          </ProtectedRoute>
        }
      />
      <Route
        path="/entries/recently-deleted"
        element={
          <ProtectedRoute>
            <RecentlyDeleted />
          </ProtectedRoute>
        }
      />
      <Route
        path="/entries/:entryId/edit"
        element={
          <ProtectedRoute>
            <JournalEntry editing />
          </ProtectedRoute>
        }
      />
      <Route
        path="/entries/:entryId"
        element={
          <ProtectedRoute>
            <JournalEntry />
          </ProtectedRoute>
        }
      />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Route>,
  ),
);

export default function App() {
  return <RouterProvider router={router} />;
}
