import { useState } from 'react';
import { Delete, Fingerprint, KeyRound, Lock, ScanFace } from 'lucide-react';
import type { CompanyProfile } from '../types/models';

interface LockScreenProps {
  profile: CompanyProfile;
  onUnlock: () => void;
}

export function LockScreen({ profile, onUnlock }: LockScreenProps) {
  const supportsBiometric = profile.securityMode === 'FINGERPRINT' || profile.securityMode === 'FACE';
  const [usePinFallback, setUsePinFallback] = useState(!supportsBiometric);
  const [enteredPin, setEnteredPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);

  const handleDigit = (digit: string) => {
    setError(null);
    if (enteredPin.length >= 4) return;
    const next = enteredPin + digit;
    setEnteredPin(next);
    if (next.length === 4) {
      if (next === profile.pinCode) {
        onUnlock();
      } else {
        setError('Incorrect PIN. Please try again.');
        setTimeout(() => setEnteredPin(''), 220);
      }
    }
  };

  const handleBackspace = () => {
    setError(null);
    setEnteredPin((prev) => prev.slice(0, -1));
  };

  const handleBiometricVerify = () => {
    setError(null);
    setScanning(true);
    setTimeout(() => {
      setScanning(false);
      onUnlock();
    }, 450);
  };

  return (
    <div className="min-h-screen bg-[#F6F7F9] flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-slate-900 text-white mx-auto flex items-center justify-center">
            <Lock className="w-5 h-5" />
          </div>
          <p className="text-xs font-medium text-[#8A5D0F]">KaratLedger Vault</p>
          <h1 className="text-xl font-bold text-slate-950 tracking-tight">
            {profile.companyName || 'Workshop Ledger'}
          </h1>
          <p className="text-xs text-slate-500">
            {usePinFallback
              ? 'Enter your 4-digit security PIN to unlock'
              : profile.securityMode === 'FINGERPRINT'
                ? 'Authenticate with Android Biometric Fingerprint'
                : 'Authenticate with Face Recognition'}
          </p>
        </div>

        {!usePinFallback && supportsBiometric ? (
          <div className="space-y-5 pt-2">
            <button
              type="button"
              onClick={handleBiometricVerify}
              disabled={scanning}
              className="w-full py-8 rounded-2xl border border-slate-200 bg-slate-50 hover:bg-slate-100 transition-colors flex flex-col items-center justify-center gap-3"
            >
              <div
                className={`w-16 h-16 rounded-full flex items-center justify-center transition-transform ${
                  scanning
                    ? 'bg-[#8A5D0F] text-white scale-95'
                    : 'bg-white border border-slate-300 text-slate-900'
                }`}
              >
                {profile.securityMode === 'FINGERPRINT' ? (
                  <Fingerprint className="w-8 h-8" />
                ) : (
                  <ScanFace className="w-8 h-8" />
                )}
              </div>
              <span className="text-sm font-semibold text-slate-900">
                {scanning
                  ? 'Verifying Biometrics...'
                  : profile.securityMode === 'FINGERPRINT'
                    ? 'Touch Fingerprint Sensor'
                    : 'Scan Face to Unlock'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setUsePinFallback(true)}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 text-sm font-medium text-slate-700 hover:text-slate-950 rounded-xl border border-slate-200 hover:bg-slate-50 transition-colors"
            >
              <KeyRound className="w-4 h-4" />
              Use 4-Digit PIN Fallback
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            {/* PIN Dots */}
            <div className="flex items-center justify-center gap-4 py-1" aria-label="PIN entry progress">
              {[0, 1, 2, 3].map((idx) => (
                <span
                  key={idx}
                  className={`w-3.5 h-3.5 rounded-full border transition-colors ${
                    enteredPin.length > idx
                      ? 'bg-slate-900 border-slate-900'
                      : 'bg-white border-slate-300'
                  }`}
                />
              ))}
            </div>

            {error && (
              <p role="alert" className="text-center text-xs font-medium text-red-700">
                {error}
              </p>
            )}

            {/* Custom Tactile Numeric Keypad */}
            <div className="grid grid-cols-3 gap-2.5">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((num) => (
                <button
                  key={num}
                  type="button"
                  onClick={() => handleDigit(num)}
                  className="min-h-[52px] rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 active:bg-slate-200 text-lg font-mono-num font-semibold text-slate-900 transition-colors"
                >
                  {num}
                </button>
              ))}
              {supportsBiometric ? (
                <button
                  type="button"
                  aria-label="Switch to biometric unlock"
                  onClick={() => {
                    setError(null);
                    setEnteredPin('');
                    setUsePinFallback(false);
                  }}
                  className="min-h-[52px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-700 transition-colors"
                >
                  {profile.securityMode === 'FINGERPRINT' ? (
                    <Fingerprint className="w-5 h-5" />
                  ) : (
                    <ScanFace className="w-5 h-5" />
                  )}
                </button>
              ) : (
                <div />
              )}
              <button
                type="button"
                onClick={() => handleDigit('0')}
                className="min-h-[52px] rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 active:bg-slate-200 text-lg font-mono-num font-semibold text-slate-900 transition-colors"
              >
                0
              </button>
              <button
                type="button"
                aria-label="Delete last PIN digit"
                onClick={handleBackspace}
                className="min-h-[52px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-700 transition-colors"
              >
                <Delete className="w-5 h-5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
