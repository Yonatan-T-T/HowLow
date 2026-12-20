import React, { useState, useEffect } from "react";
import {
  X,
  Copy,
  Check,
  Clock,
  AlertCircle,
  RefreshCw,
  History,
  Send,
  Zap,
  CreditCard,
  ShieldCheck,
  CheckCircle2,
  ExternalLink,
} from "lucide-react";
import { useUser } from "../context/UserContext";
import { useLanguage } from "../context/LanguageContext";
import { api } from "../services/api";
import { getTelegramInitData, openExternalLink } from "../telegram/telegram";
import type { AgentAccount, TopUpRequest } from "../types/auction";

export const WalletTopUpModal: React.FC = () => {
  const { currentUser, isTopUpOpen, closeTopUp, refreshUser } = useUser();
  const { t } = useLanguage();

  // Active view: "chapa" | "form" | "history"
  const [activeTab, setActiveTab] = useState<"chapa" | "form" | "history">("chapa");

  // Chapa Instant Payment state
  const [chapaAmount, setChapaAmount] = useState<string>("100.00");
  const [isChapaLoading, setIsChapaLoading] = useState<boolean>(false);
  const [chapaError, setChapaError] = useState<string | null>(null);
  const [isSyncingChapa, setIsSyncingChapa] = useState<boolean>(false);
  const [chapaSyncMsg, setChapaSyncMsg] = useState<string | null>(null);
  const [awaitingPayment, setAwaitingPayment] = useState<{
    txRef: string;
    amount: number;
    checkoutUrl: string;
  } | null>(null);
  const [isVerifyingAwaiting, setIsVerifyingAwaiting] = useState<boolean>(false);
  const [paymentSuccessData, setPaymentSuccessData] = useState<{
    amount: number;
    newBalance: number;
    txRef: string;
  } | null>(null);

  // Form states matching user's Telebirr modal reference
  const [amount, setAmount] = useState<string>("50.00");
  const [senderPhone, setSenderPhone] = useState<string>("");
  const [transactionNumber, setTransactionNumber] = useState<string>("");
  const [agentAccount, setAgentAccount] = useState<AgentAccount>({
    receiverPhoneNumber: "0942618861",
    receiverName: "Tekleweyni alemayehu brhane",
  });

  // UI helpers
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successRequest, setSuccessRequest] = useState<TopUpRequest | null>(
    null,
  );
  const [myRequests, setMyRequests] = useState<TopUpRequest[]>([]);
  const [isLoadingRequests, setIsLoadingRequests] = useState<boolean>(false);

  // 10-minute timer countdown simulation
  const [timeLeft, setTimeLeft] = useState<number>(600); // 10 minutes in seconds

  useEffect(() => {
    if (!isTopUpOpen) return;

    // Reset countdown
    setTimeLeft(600);
    const timer = setInterval(() => {
      setTimeLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);

    return () => clearInterval(timer);
  }, [isTopUpOpen]);

  // Load random agent receiver account and user phone on open
  useEffect(() => {
    if (isTopUpOpen && currentUser) {
      setSenderPhone(currentUser.phoneNumber || "");
      setErrorMsg(null);
      setSuccessRequest(null);

      // Fetch fresh random receiver account
      api
        .getAgentAccount()
        .then((acc) => setAgentAccount(acc))
        .catch(() => {
          // fallback default
          setAgentAccount({
            receiverPhoneNumber: "0942618861",
            receiverName: "Tekleweyni alemayehu brhane",
          });
        });

      // Load existing requests
      fetchMyRequests();
    }
  }, [isTopUpOpen, currentUser]);

  const fetchMyRequests = async () => {
    try {
      setIsLoadingRequests(true);
      const data = await api.getMyTopUpRequests();
      setMyRequests(data);
    } catch (err) {
      console.warn("Could not load my requests:", err);
    } finally {
      setIsLoadingRequests(false);
    }
  };

  // Auto-poll Chapa transaction status when payment is active in new tab
  useEffect(() => {
    if (!awaitingPayment) return;

    let isCancelled = false;
    const interval = setInterval(async () => {
      try {
        const res = await api.verifyChapaPayment(awaitingPayment.txRef);
        if (isCancelled) return;
        if (
          res.success &&
          (res.status?.toUpperCase() === "SUCCESS" ||
            res.status?.toUpperCase() === "PAID" ||
            res.status?.toUpperCase() === "COMPLETED")
        ) {
          clearInterval(interval);
          setPaymentSuccessData({
            amount: res.amount,
            newBalance: res.newBalance,
            txRef: awaitingPayment.txRef,
          });
          setAwaitingPayment(null);
          localStorage.removeItem("last_chapa_tx_ref");
          await refreshUser();
        }
      } catch {
        // Still pending or network waiting, continue polling
      }
    }, 3500);

    return () => {
      isCancelled = true;
      clearInterval(interval);
    };
  }, [awaitingPayment, refreshUser]);

  // Listen for storage events in case the callback completes in another tab
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === "chapa_payment_success") {
        refreshUser();
        if (awaitingPayment) {
          api.syncChapaPayments().then((res) => {
            if (res.creditedCount > 0) {
              setPaymentSuccessData({
                amount: awaitingPayment.amount,
                newBalance: res.currentBalance,
                txRef: awaitingPayment.txRef,
              });
              setAwaitingPayment(null);
            }
          });
        }
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [awaitingPayment, refreshUser]);

  if (!isTopUpOpen || !currentUser || currentUser.role === "Admin") return null;

  const handleCopy = (text: string, fieldName: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(fieldName);
    setTimeout(() => {
      setCopiedField(null);
    }, 2000);
  };

  const formatTimer = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  const presets = [300, 500, 1000, 3000, 5000];
  const chapaPresets = [50, 100, 250, 500, 1000];

  const handleChapaPay = async () => {
    const parsed = parseFloat(chapaAmount);
    if (isNaN(parsed) || parsed < 5) {
      setChapaError("Please enter an amount of at least 5.00 ETB.");
      return;
    }

    // Inside the Telegram Mini App, Chapa opens in the phone's browser instead of a new tab.
    const inTelegram = getTelegramInitData() !== null;

    // Pre-open new tab synchronously on click to prevent popup blockers
    let paymentTab: Window | null = null;
    try {
      if (!inTelegram) paymentTab = window.open("", "_blank");
      if (paymentTab) {
        paymentTab.document.write(
          "<!DOCTYPE html><html><head><title>Connecting to Chapa...</title><style>body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;} .box{text-align:center;padding:32px;background:#1e293b;border-radius:24px;border:1px solid #334155;} .loader{width:36px;height:36px;border:3px solid rgba(16,185,129,0.2);border-top-color:#10b981;border-radius:50%;animation:spin 1s linear infinite;margin:0 auto 16px;} @keyframes spin{to{transform:rotate(360deg);}}</style></head><body><div class='box'><div class='loader'></div><h3 style='margin:0 0 6px 0;'>Opening Chapa Checkout</h3><p style='color:#94a3b8;font-size:12px;margin:0;'>Please wait while we connect securely...</p></div></body></html>",
        );
      }
    } catch {
      // Ignore if browser restricts opening blank window
    }

    try {
      setIsChapaLoading(true);
      setChapaError(null);
      const returnUrl = `${window.location.origin}/payment-callback`;
      const res = await api.initializeChapaPayment(parsed, returnUrl);
      if (res.success && res.checkoutUrl) {
        if (res.txRef) {
          localStorage.setItem("last_chapa_tx_ref", res.txRef);
        }

        // In Telegram, Telegram opens Chapa and this screen keeps checking the payment status.
        const openedByTelegram =
          inTelegram && openExternalLink(res.checkoutUrl);
        if (!openedByTelegram) {
          if (paymentTab && !paymentTab.closed) {
            paymentTab.location.href = res.checkoutUrl;
          } else {
            window.open(res.checkoutUrl, "_blank");
          }
        }

        // Set active awaiting state in this tab so it polls automatically
        setAwaitingPayment({
          txRef: res.txRef || `tx_${Date.now()}`,
          amount: parsed,
          checkoutUrl: res.checkoutUrl,
        });
      } else {
        if (paymentTab && !paymentTab.closed) paymentTab.close();
        setChapaError(res.message || "Failed to initialize payment with Chapa.");
      }
    } catch (err: any) {
      if (paymentTab && !paymentTab.closed) paymentTab.close();
      setChapaError(
        err.response?.data?.message ||
          "Payment initiation failed. Please check Chapa API configuration.",
      );
    } finally {
      setIsChapaLoading(false);
    }
  };

  const handleSyncChapa = async () => {
    try {
      setIsSyncingChapa(true);
      setChapaSyncMsg(null);
      const res = await api.syncChapaPayments();
      if (res.creditedCount > 0) {
        setChapaSyncMsg(
          `Success! Credited ${res.creditedCount} payment(s) to your wallet (+${res.currentBalance.toFixed(2)} ETB total balance)!`,
        );
        await refreshUser();
      } else {
        setChapaSyncMsg(
          res.message || "No pending payments completed yet. If you just paid, give it 10 seconds and try again.",
        );
      }
    } catch (err: any) {
      setChapaSyncMsg(
        err.response?.data?.message || "Failed to synchronize payments with Chapa.",
      );
    } finally {
      setIsSyncingChapa(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount < 50 || parsedAmount > 15000) {
      setErrorMsg("Amount must be between 50.00 ETB and 15,000.00 ETB.");
      return;
    }

    if (!transactionNumber.trim() || transactionNumber.trim().length < 6) {
      setErrorMsg(
        "Please enter a valid Telebirr transaction number (at least 6 characters).",
      );
      return;
    }

    try {
      setIsSubmitting(true);
      setErrorMsg(null);

      const created = await api.submitTopUpRequest({
        amount: parsedAmount,
        receiverPhoneNumber: agentAccount.receiverPhoneNumber,
        receiverName: agentAccount.receiverName,
        transactionNumber: transactionNumber.trim(),
        senderPhoneNumber: senderPhone.trim() || currentUser.phoneNumber,
      });

      setSuccessRequest(created);
      await fetchMyRequests();
      await refreshUser();
      setTransactionNumber("");
    } catch (err: any) {
      setErrorMsg(
        err.response?.data?.message ||
          "Failed to submit top-up request. Please verify the transaction details.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const pendingCount = myRequests.filter((r) => r.status === "Pending").length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-md animate-fade-in overflow-y-auto">
      <div className="relative w-full max-w-lg rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 sm:p-7 overflow-hidden my-auto">
        {/* Close Button */}
        <button
          onClick={closeTopUp}
          className="absolute top-4 right-4 p-2 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white bg-slate-100 hover:bg-slate-200 dark:bg-slate-800/60 dark:hover:bg-slate-800 transition-colors z-10"
          aria-label="Close modal"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Telebirr Authentic Logo Header */}
        <div className="flex flex-col items-center justify-center pt-1 pb-4">
          <div className="flex items-center gap-2.5">
            <svg
              className="w-10 h-10 shrink-0"
              viewBox="0 0 100 100"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                d="M50 8 C50 35 65 50 92 50 C65 50 50 65 50 92 C50 65 35 50 8 50 C35 50 50 35 50 8 Z"
                fill="#008FD5"
              />
              <path
                d="M38 48 C30 48 24 55 24 64 C24 73 31 80 40 80 C48 80 54 74 54 66 C54 59 49 55 43 55 C38 55 35 58 35 62 C35 65 38 67 41 67"
                stroke="#008FD5"
                strokeWidth="6"
                strokeLinecap="round"
                fill="none"
              />
            </svg>
            <div className="leading-none text-left">
              <div className="text-[#008FD5] font-black text-2xl tracking-tight">
                ቴሌብር
              </div>
              <div className="text-[#ECA512] font-black text-2xl tracking-tight -mt-0.5">
                telebirr
              </div>
            </div>
          </div>
        </div>

        {/* Tab switcher: Chapa / Manual / History */}
        <div className="flex items-center justify-between mb-4 border-b border-slate-200 dark:border-slate-800 pb-2">
          <div className="flex gap-1.5 sm:gap-2">
            <button
              onClick={() => {
                setActiveTab("chapa");
                setSuccessRequest(null);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                activeTab === "chapa" && !successRequest
                  ? "bg-gradient-to-r from-emerald-600 to-teal-500 text-white shadow-sm"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              <Zap className="w-3.5 h-3.5 text-amber-300" />
              <span>Chapa Instant</span>
            </button>
            <button
              onClick={() => {
                setActiveTab("form");
                setSuccessRequest(null);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                activeTab === "form" && !successRequest
                  ? "bg-[#008FD5] text-white shadow-sm"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              <span>Manual Telebirr</span>
            </button>
            <button
              onClick={() => setActiveTab("history")}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                activeTab === "history"
                  ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-sm"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>{t("wallet.requestStatus")}</span>
              {pendingCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-500 text-white font-bold ml-1">
                  {pendingCount}
                </span>
              )}
            </button>
          </div>

          <div className="text-right">
            <span className="text-[10px] text-slate-500 dark:text-slate-400 block">
              {t("wallet.balanceLabel")}
            </span>
            <span className="text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400">
              {currentUser.balance.toFixed(2)} ETB
            </span>
          </div>
        </div>

        {/* Success / Pending Confirmation View */}
        {successRequest ? (
          <div className="space-y-4 animate-fade-in py-2">
            <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300">
              <div className="flex items-start gap-3">
                <Clock className="w-5 h-5 text-amber-500 shrink-0 mt-0.5 animate-pulse" />
                <div>
                  <h4 className="font-bold text-sm">
                    {t("wallet.requestSubmittedTitle")}
                  </h4>
                  <p className="text-xs mt-1 text-slate-600 dark:text-slate-400 leading-relaxed">
                    {t("wallet.requestSubmittedDesc", {
                      amount: successRequest.amount.toFixed(2),
                      txn: successRequest.transactionNumber,
                    })}
                  </p>
                </div>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-200 dark:border-slate-800/80">
                <span className="text-slate-500">Status:</span>
                <span className="font-bold uppercase px-2 py-0.5 rounded bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                  {successRequest.status === "Pending"
                    ? t("wallet.statusPending")
                    : successRequest.status === "Approved"
                      ? t("wallet.statusApproved")
                      : t("wallet.statusRejected")}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-200 dark:border-slate-800/80">
                <span className="text-slate-500">{t("wallet.yourPhone")}</span>
                <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                  {successRequest.senderPhoneNumber}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-200 dark:border-slate-800/80">
                <span className="text-slate-500">Sent to:</span>
                <span className="font-mono text-slate-800 dark:text-slate-200">
                  {successRequest.receiverPhoneNumber} (
                  {successRequest.receiverName})
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-500">Submitted at:</span>
                <span className="font-mono text-slate-600 dark:text-slate-400">
                  {new Date(successRequest.createdAt).toLocaleTimeString()}
                </span>
              </div>
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => setActiveTab("history")}
                className="flex-1 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-bold text-slate-800 dark:text-white transition-all flex items-center justify-center gap-1.5"
              >
                <History className="w-3.5 h-3.5" />
                <span>{t("wallet.trackStatus")}</span>
              </button>
              <button
                onClick={() => setSuccessRequest(null)}
                className="flex-1 py-2.5 rounded-xl bg-[#008FD5] hover:bg-[#007cb8] text-xs font-bold text-white transition-all"
              >
                {t("wallet.newRequest")}
              </button>
            </div>
          </div>
        ) : activeTab === "history" ? (
          /* Request Status History View */
          <div className="space-y-3 animate-fade-in">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                {t("wallet.recentRequests")}
              </h4>
              <button
                onClick={fetchMyRequests}
                className="text-xs text-[#008FD5] hover:underline flex items-center gap-1"
              >
                <RefreshCw
                  className={`w-3 h-3 ${isLoadingRequests ? "animate-spin" : ""}`}
                />
                <span>{t("wallet.refreshBtn")}</span>
              </button>
            </div>

            {myRequests.length === 0 ? (
              <div className="text-center py-8 text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950 rounded-2xl border border-slate-200 dark:border-slate-800">
                {t("wallet.noRequestsYet")}
              </div>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {myRequests.map((req) => (
                  <div
                    key={req.id}
                    className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-slate-900 dark:text-white text-sm">
                        {req.amount.toFixed(2)} ETB
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${
                          req.status === "Approved"
                            ? "bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border-emerald-500/30"
                            : req.status === "Rejected"
                              ? "bg-rose-500/20 text-rose-700 dark:text-rose-400 border-rose-500/30"
                              : "bg-amber-500/20 text-amber-700 dark:text-amber-400 border-amber-500/30 animate-pulse"
                        }`}
                      >
                        {req.status === "Pending"
                          ? t("wallet.statusPending")
                          : req.status === "Approved"
                            ? t("wallet.statusApproved")
                            : t("wallet.statusRejected")}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      <span>Txn: {req.transactionNumber}</span>
                      <span>
                        {new Date(req.createdAt).toLocaleDateString()}
                      </span>
                    </div>

                    <div className="text-[10px] text-slate-500 truncate">
                      To: {req.receiverPhoneNumber} ({req.receiverName})
                    </div>

                    {req.adminNotes && (
                      <div className="text-[10px] text-rose-600 dark:text-rose-400 bg-rose-500/10 p-1.5 rounded-lg border border-rose-500/20">
                        Admin Note: {req.adminNotes}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : activeTab === "chapa" ? (
          paymentSuccessData ? (
            /* Chapa Payment Verified Success State */
            <div className="space-y-4 animate-fade-in py-3 text-center">
              <div className="w-16 h-16 rounded-3xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 flex items-center justify-center mx-auto shadow-lg shadow-emerald-500/20">
                <CheckCircle2 className="w-10 h-10" />
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 block mb-1">
                  Automatic Deposit Confirmed
                </span>
                <h3 className="text-xl font-black text-slate-900 dark:text-white">
                  Payment Verified!
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Your wallet has been credited successfully.
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-center space-y-1.5">
                <div className="text-2xl font-black font-mono text-emerald-600 dark:text-emerald-400">
                  +{paymentSuccessData.amount.toFixed(2)} ETB
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  New Balance:{" "}
                  <strong className="font-mono text-slate-900 dark:text-white">
                    {paymentSuccessData.newBalance.toFixed(2)} ETB
                  </strong>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setPaymentSuccessData(null);
                  closeTopUp();
                }}
                className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white font-bold text-sm shadow-md shadow-emerald-500/20 transition-all cursor-pointer"
              >
                Done
              </button>
            </div>
          ) : awaitingPayment ? (
            /* Active Waiting State while user completes payment in the new tab */
            <div className="space-y-4 animate-fade-in py-1">
              <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-800 dark:text-emerald-300">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-500 flex items-center justify-center shrink-0 mt-0.5 animate-pulse">
                    <RefreshCw className="w-5 h-5 animate-spin" />
                  </div>
                  <div>
                    <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                      Checkout Opened in a New Tab
                    </h4>
                    <p className="text-xs mt-1 text-slate-600 dark:text-slate-400 leading-relaxed">
                      Complete your <strong>{awaitingPayment.amount.toFixed(2)} ETB</strong> test payment on Chapa in the other tab.
                    </p>
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Amount:</span>
                  <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-sm">
                    {awaitingPayment.amount.toFixed(2)} ETB
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Status:</span>
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-amber-500/20 text-amber-600 dark:text-amber-400 font-bold uppercase text-[10px] border border-amber-500/30 animate-pulse">
                    <Clock className="w-3 h-3" />
                    Listening for payment...
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 pt-2 border-t border-slate-200 dark:border-slate-800/80 leading-relaxed">
                  You don't need to navigate back. As soon as you authorize the payment on Chapa, this screen will automatically detect it and credit your account!
                </p>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={async () => {
                    setIsVerifyingAwaiting(true);
                    setChapaSyncMsg(null);
                    try {
                      const res = await api.verifyChapaPayment(awaitingPayment.txRef);
                      if (
                        res.success &&
                        (res.status?.toUpperCase() === "SUCCESS" ||
                          res.status?.toUpperCase() === "PAID" ||
                          res.status?.toUpperCase() === "COMPLETED")
                      ) {
                        setPaymentSuccessData({
                          amount: res.amount,
                          newBalance: res.newBalance,
                          txRef: awaitingPayment.txRef,
                        });
                        setAwaitingPayment(null);
                        localStorage.removeItem("last_chapa_tx_ref");
                        await refreshUser();
                      } else {
                        setChapaSyncMsg(
                          res.message || "Payment not recorded yet. Please complete checkout on Chapa.",
                        );
                      }
                    } catch (e: any) {
                      setChapaSyncMsg(
                        e.response?.data?.message || "Payment not completed yet.",
                      );
                    } finally {
                      setIsVerifyingAwaiting(false);
                    }
                  }}
                  disabled={isVerifyingAwaiting}
                  className="flex-1 py-3 px-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white font-bold text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-sm"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${isVerifyingAwaiting ? "animate-spin" : ""}`}
                  />
                  <span>
                    {isVerifyingAwaiting
                      ? "Verifying..."
                      : "I've Paid — Check Status"}
                  </span>
                </button>

                <a
                  href={awaitingPayment.checkoutUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    if (openExternalLink(awaitingPayment.checkoutUrl)) {
                      e.preventDefault();
                    }
                  }}
                  className="py-3 px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs transition-all flex items-center justify-center gap-1.5"
                  title="Re-open Chapa Tab"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Re-open</span>
                </a>
              </div>

              {chapaSyncMsg && (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-2">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{chapaSyncMsg}</span>
                </div>
              )}

              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setAwaitingPayment(null);
                    setChapaSyncMsg(null);
                  }}
                  className="text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 underline cursor-pointer"
                >
                  Cancel and change amount
                </button>
              </div>
            </div>
          ) : (
            /* Chapa Instant Automatic Checkout Setup View */
            <div className="space-y-4 animate-fade-in py-1">
              <div className="p-3.5 rounded-2xl bg-gradient-to-r from-emerald-500/10 via-teal-500/10 to-transparent border border-emerald-500/20 text-xs">
                <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-bold mb-1">
                  <Zap className="w-4 h-4 text-emerald-500" />
                  <span>Instant Automatic Deposit</span>
                </div>
                <p className="text-slate-600 dark:text-slate-400 text-[11px] leading-relaxed">
                  Pay securely via <strong>Telebirr, CBEBirr, AwashBirr, or Debit Cards</strong>. Checkout opens in a <strong>new tab</strong> so you never lose your page.
                </p>
              </div>

              {chapaError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{chapaError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                  Top-Up Amount (ETB)
                </label>
                <div className="relative">
                  <input
                    type="number"
                    min="5"
                    step="1"
                    value={chapaAmount}
                    onChange={(e) => setChapaAmount(e.target.value)}
                    placeholder="100.00"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white font-mono font-bold text-base focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <span className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-xs font-bold text-slate-400">
                    ETB
                  </span>
                </div>

                {/* Quick Presets */}
                <div className="grid grid-cols-5 gap-1.5 mt-2">
                  {chapaPresets.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setChapaAmount(amt.toString())}
                      className={`py-1.5 px-2 rounded-lg text-xs font-mono font-bold transition-all border ${
                        parseFloat(chapaAmount) === amt
                          ? "bg-emerald-500 text-white border-emerald-500 shadow-sm"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-500/50"
                      }`}
                    >
                      {amt}
                    </button>
                  ))}
                </div>
              </div>

              {/* Payment channels */}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800/80">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-2">
                  Supported Channels:
                </span>
                <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
                  <span className="px-2 py-1 rounded-lg bg-[#008FD5]/15 text-[#008FD5] border border-[#008FD5]/30">
                    Telebirr
                  </span>
                  <span className="px-2 py-1 rounded-lg bg-purple-500/15 text-purple-600 dark:text-purple-300 border border-purple-500/30">
                    CBEBirr
                  </span>
                  <span className="px-2 py-1 rounded-lg bg-blue-500/15 text-blue-600 dark:text-blue-300 border border-blue-500/30">
                    AwashBirr
                  </span>
                  <span className="px-2 py-1 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30">
                    Debit Cards
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleChapaPay}
                disabled={isChapaLoading || !parseFloat(chapaAmount) || parseFloat(chapaAmount) < 5}
                className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white font-bold text-sm shadow-md shadow-emerald-500/20 transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {isChapaLoading ? (
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <CreditCard className="w-4 h-4" />
                )}
                <span>
                  {isChapaLoading
                    ? "Opening Chapa Checkout..."
                    : `Pay ${parseFloat(chapaAmount) || 0} ETB with Chapa`}
                </span>
                <ExternalLink className="w-4 h-4 ml-1 opacity-80" />
              </button>

              {chapaSyncMsg && (
                <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-300 flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                  <span>{chapaSyncMsg}</span>
                </div>
              )}

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                <div className="text-[11px] text-slate-500">
                  Already paid in another tab?
                </div>
                <button
                  type="button"
                  onClick={handleSyncChapa}
                  disabled={isSyncingChapa}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600/10 text-emerald-600 dark:text-emerald-400 font-bold hover:bg-emerald-600/20 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncingChapa ? "animate-spin" : ""}`} />
                  <span>{isSyncingChapa ? "Checking..." : "Sync Balance Now"}</span>
                </button>
              </div>

              <div className="text-center flex items-center justify-center gap-1 text-[11px] text-slate-400">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                <span>Chapa Test Mode &bull; Opens in a new tab</span>
              </div>
            </div>
          )
        ) : (
          /* Main Deposit Form Matching the User's Screenshot */
          <form onSubmit={handleSubmit} className="space-y-3.5 animate-fade-in">
            {/* Green Notification Box matching user's image */}
            <div className="p-3 sm:p-3.5 rounded-2xl bg-[#235827] text-white text-xs sm:text-[13px] leading-snug font-medium shadow-md">
              <div className="flex items-center justify-between mb-1 text-[11px] font-bold text-emerald-200">
                <span className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  <span>{t("wallet.timeLimit")}</span>
                </span>
                <span className="font-mono bg-black/30 px-2 py-0.5 rounded">
                  {formatTimer(timeLeft)}
                </span>
              </div>
              {t("wallet.timeLimitDesc")}
            </div>

            {/* Error Message */}
            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Payment Details with copy icons matching user's image */}
            <div className="space-y-2 py-1">
              {/* Account Number */}
              <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                <div className="flex items-center gap-1.5 text-[#1e3a5f] dark:text-blue-200 font-bold">
                  <span>{t("wallet.accountNumber")}</span>
                  <span className="font-mono font-extrabold text-[#008FD5] dark:text-[#38bdf8] text-sm sm:text-base">
                    {agentAccount.receiverPhoneNumber}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    handleCopy(agentAccount.receiverPhoneNumber, "phone")
                  }
                  className="p-1 text-[#5b8a3c] hover:text-[#456b2c] dark:text-emerald-400 transition-colors"
                  title="Copy Phone Number"
                >
                  {copiedField === "phone" ? (
                    <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>

              {/* Receiver Name */}
              <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                <div className="flex items-center gap-1.5 text-[#1e3a5f] dark:text-blue-200 font-bold truncate">
                  <span className="shrink-0">{t("wallet.accountName")}</span>
                  <span className="text-slate-800 dark:text-slate-100 font-medium truncate">
                    {agentAccount.receiverName}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(agentAccount.receiverName, "name")}
                  className="p-1 text-[#5b8a3c] hover:text-[#456b2c] dark:text-emerald-400 transition-colors shrink-0"
                  title="Copy Receiver Name"
                >
                  {copiedField === "name" ? (
                    <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Amount input row matching user's image */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
              <label className="text-xs sm:text-[13px] font-bold text-[#1e3a5f] dark:text-blue-200">
                {t("wallet.amountRange")}
              </label>
              <input
                type="number"
                min="50"
                max="15000"
                step="any"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full sm:w-36 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono text-center font-bold text-sm focus:outline-none focus:ring-1 focus:ring-[#008FD5] shadow-inner"
              />
            </div>

            {/* Preset Amount Chips matching user's image */}
            <div>
              <span className="block text-xs font-semibold text-[#1e3a5f] dark:text-blue-200 mb-1.5">
                {t("wallet.selectAmount")}
              </span>
              <div className="grid grid-cols-5 gap-1.5">
                {presets.map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setAmount(val.toFixed(2))}
                    className={`py-1.5 rounded-md border text-xs font-mono font-semibold transition-all ${
                      parseFloat(amount) === val
                        ? "bg-[#008FD5] border-[#008FD5] text-white shadow-sm"
                        : "border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800"
                    }`}
                  >
                    {val >= 1000 ? `${(val / 1000).toFixed(0)} 000` : val}
                  </button>
                ))}
              </div>
            </div>

            {/* User's registered phone number row matching user's image */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
              <label className="text-xs sm:text-[13px] font-bold text-[#1e3a5f] dark:text-blue-200">
                {t("wallet.yourPhone")}
              </label>
              <input
                type="text"
                required
                placeholder="09XXXXXXXX"
                value={senderPhone}
                onChange={(e) => setSenderPhone(e.target.value)}
                className="w-full sm:w-44 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white font-mono text-center font-bold text-sm focus:outline-none focus:ring-1 focus:ring-[#008FD5]"
              />
            </div>

            {/* Telebirr Transaction Number input */}
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">
                  {t("wallet.txNumberLabel")}
                </label>
                <span className="text-[10px] text-[#008FD5] dark:text-blue-300 font-semibold">
                  {t("wallet.fromTelebirrSms")}
                </span>
              </div>
              <input
                type="text"
                required
                placeholder="e.g. CIL45G7X89 or transaction code"
                value={transactionNumber}
                onChange={(e) =>
                  setTransactionNumber(e.target.value.toUpperCase())
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#008FD5]/40 focus:border-[#008FD5] uppercase placeholder:normal-case placeholder-slate-400"
              />
              <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-1">
                {t("wallet.smsHelp")}
              </span>
            </div>

            {/* Submit Request Button */}
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3 rounded-2xl bg-[#008FD5] hover:bg-[#007cb8] active:scale-[0.99] disabled:opacity-50 text-white font-bold text-sm transition-all shadow-lg shadow-sky-500/20 flex items-center justify-center gap-2 mt-2"
            >
              {isSubmitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>{t("wallet.submittingRequest")}</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>{t("wallet.submitRequestBtn")}</span>
                </>
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
