import { useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  MessageCircle,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { KarigarAccountSync } from '../types/karigarSync';
import {
  buildKarigarAppInstallUrl,
  buildKarigarInviteMessage,
  buildSmsDeepLink,
  buildWhatsAppDeepLink,
  normalizeLoginPhone,
} from '../lib/karigarSyncLogic';
import { Avatar } from './Avatar';

interface KarigarInviteModalProps {
  account: KarigarAccountSync;
  otp: string;
  companyName: string;
  isNewKarigar?: boolean;
  onRegenerateOtp: () => Promise<void>;
  onClose: () => void;
}

export function KarigarInviteModal({
  account,
  otp,
  companyName,
  isNewKarigar = false,
  onRegenerateOtp,
  onClose,
}: KarigarInviteModalProps) {
  const [copiedField, setCopiedField] = useState<'MSG' | 'URL' | 'OTP' | null>(null);
  const [regenerating, setRegenerating] = useState(false);

  const origin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'https://karatledger.app';
  const appUrl = buildKarigarAppInstallUrl(origin, account.mobileNumber);
  const loginId = normalizeLoginPhone(account.mobileNumber) || account.mobileNumber;
  const inviteMessage = buildKarigarInviteMessage({
    companyName,
    karigarName: account.name,
    mobileNumber: account.mobileNumber,
    otp,
    appUrl,
  });

  const targetWhatsAppPhone = account.whatsappNumber || account.mobileNumber;
  const waLink = buildWhatsAppDeepLink(targetWhatsAppPhone, inviteMessage);
  const smsLink = buildSmsDeepLink(account.mobileNumber, inviteMessage);

  const handleCopy = async (text: string, field: 'MSG' | 'URL' | 'OTP') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleRegenerate = async () => {
    setRegenerating(true);
    try {
      await onRegenerateOtp();
    } finally {
      setRegenerating(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="karigar-invite-modal-title"
      data-testid="karigar-invite-modal"
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
    >
      <div className="w-full max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-[#FFFDF7]">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8A5D0F]">
              {isNewKarigar ? 'Goldsmith Created — Send App Invite' : 'Karigar App Access & OTP'}
            </p>
            <h2 id="karigar-invite-modal-title" className="text-base font-bold text-slate-950">
              Notify {account.name} via SMS &amp; WhatsApp
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close invite modal"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {/* Karigar Identity Card */}
          <div className="flex items-center gap-3.5 p-3.5 rounded-xl border border-slate-200 bg-slate-50">
            <Avatar src={account.photoDataUrl || null} name={account.name} size="md" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-slate-950 truncate">{account.name}</p>
              <p className="text-xs text-slate-600 font-mono-num">
                Login ID (Phone): <strong className="text-slate-950">{loginId}</strong>
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                Photo &amp; Phone Number are locked to your workshop controls
              </p>
            </div>
          </div>

          {/* Owner-Generated OTP Box */}
          <div className="rounded-xl border border-[#E5C98B] bg-[#FFFBF0] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#7A520D]">
                <KeyRound className="w-4 h-4" />
                Owner-Generated Login OTP
              </div>
              <button
                type="button"
                disabled={regenerating}
                onClick={() => void handleRegenerate()}
                data-testid="invite-regenerate-otp-btn"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#D9B66A] bg-white text-[11px] font-semibold text-[#7A520D] hover:bg-[#FEF6E2] disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${regenerating ? 'animate-spin' : ''}`} />
                New OTP
              </button>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span
                data-testid="invite-otp-code"
                className="font-mono-num text-3xl font-bold tracking-[0.22em] text-slate-950"
              >
                {otp}
              </span>
              <button
                type="button"
                onClick={() => void handleCopy(otp, 'OTP')}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                {copiedField === 'OTP' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy OTP
                  </>
                )}
              </button>
            </div>
            <p className="text-[11px] text-slate-600">
              Valid for 24 hours. Share this Login ID &amp; OTP with {account.name} after they install the Karigar App.
            </p>
          </div>

          {/* Primary SMS & WhatsApp Dispatch Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <a
              href={waLink}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="invite-send-whatsapp-link"
              className="inline-flex items-center justify-center gap-2 min-h-[46px] px-4 py-2.5 rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 transition-colors"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              Send via WhatsApp
            </a>
            <a
              href={smsLink}
              data-testid="invite-send-sms-link"
              className="inline-flex items-center justify-center gap-2 min-h-[46px] px-4 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors"
            >
              <MessageSquare className="w-4 h-4 shrink-0" />
              Send via SMS
            </a>
          </div>

          {/* Installable Karigar App Link */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
            <p className="text-xs font-semibold text-slate-800">Karigar Phone App Install Link</p>
            <p className="text-xs font-mono-num text-slate-600 break-all bg-white border border-slate-200 rounded-lg px-3 py-2">
              {appUrl}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy(appUrl, 'URL')}
                className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {copiedField === 'URL' ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedField === 'URL' ? 'Link Copied' : 'Copy App Link'}
              </button>
              <button
                type="button"
                onClick={() => void handleCopy(inviteMessage, 'MSG')}
                className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {copiedField === 'MSG' ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedField === 'MSG' ? 'Invite Copied' : 'Copy Full Message'}
              </button>
              <a
                href={appUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="invite-open-karigar-app-link"
                className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg bg-[#FFFBF0] border border-[#DFC07A] text-xs font-semibold text-[#7A520D] hover:bg-[#FEF3D6]"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Karigar App
              </a>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 leading-relaxed">
            Tapping <strong>Send via WhatsApp</strong> or <strong>Send via SMS</strong> opens your messaging app pre-filled with {account.name}&apos;s number, the installable Karigar App link, their phone Login ID, and this OTP.
          </p>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-5 py-2 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
