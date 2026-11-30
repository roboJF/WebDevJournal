import { useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import Window from './Window.jsx';
import Field from './Field.jsx';

export default function ProtectedRoute({ children }) {
  const { user, loading, encryptionUnlocked, unlockOrSetupEncryption, logout } = useAuth();
  const location = useLocation();
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event) {
    event.preventDefault();
    if (submitting) return;
    setError('');
    setSubmitting(true);
    try {
      await unlockOrSetupEncryption(passphrase);
      setPassphrase('');
    } catch (unlockError) {
      setError(
        typeof unlockError?.status === 'number'
          ? unlockError.message
          : 'Unable to unlock your journal. Check your password and try again.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (loading)
    return (
      <p className="loading" role="status">
        Loading…
      </p>
    );
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  if (!encryptionUnlocked) {
    return (
      <Window title="Unlock your journal">
        <form onSubmit={onSubmit} noValidate>
          {error && (
            <p className="alert" role="alert">
              {error}
            </p>
          )}
          <p>Enter your account password to unlock your journal on this device.</p>
          <Field
            label="Password"
            name="passphrase"
            type="password"
            autoComplete="current-password"
            autoFocus
            required
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
          />
          <button type="submit" disabled={submitting || !passphrase}>
            {submitting ? 'Unlocking…' : 'Unlock journal'}
          </button>
          <button type="button" onClick={logout} disabled={submitting}>
            Log out
          </button>
        </form>
      </Window>
    );
  }
  return children;
}
