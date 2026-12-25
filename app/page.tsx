"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { getSupabaseClient } from "@/lib/supabase";

const CATEGORY_FILTERS = ["전체", "식비", "교통", "쇼핑", "문화", "기타"] as const;
type CategoryFilter = (typeof CATEGORY_FILTERS)[number];

interface Expense {
  id: number;
  created_at: string;
  date: string;
  amount: number;
  description: string;
  category?: string | null;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  time: string;
  imagePreview?: string;
  savedCount?: number;
}

interface AttachedImage {
  data: string;
  mimeType: string;
  previewUrl: string;
  name: string;
}

const CATEGORY_BADGE_STYLES: Record<string, string> = {
  식비: "bg-amber-50 text-amber-700 border-amber-200/70 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-900/60",
  교통: "bg-sky-50 text-sky-700 border-sky-200/70 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-900/60",
  쇼핑: "bg-rose-50 text-rose-700 border-rose-200/70 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-900/60",
  문화: "bg-violet-50 text-violet-700 border-violet-200/70 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-900/60",
  기타: "bg-zinc-100 text-zinc-600 border-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700",
};

function getTodayString() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getCurrentTimeString() {
  const now = new Date();
  return now.toLocaleTimeString("ko-KR", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function compressReceiptImage(file: File): Promise<AttachedImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("이미지를 읽지 못했습니다."));
    reader.onload = () => {
      const dataUrl = reader.result;
      if (typeof dataUrl !== "string") {
        reject(new Error("이미지 형식을 읽지 못했습니다."));
        return;
      }

      const img = new Image();
      img.onerror = () => reject(new Error("이미지 로드에 실패했습니다."));
      img.onload = () => {
        const maxSide = 1400;
        let { width, height } = img;

        if (width > maxSide || height > maxSide) {
          if (width >= height) {
            height = Math.round((height * maxSide) / width);
            width = maxSide;
          } else {
            width = Math.round((width * maxSide) / height);
            height = maxSide;
          }
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");

        if (!ctx) {
          const base64 = dataUrl.split(",")[1] ?? "";
          resolve({
            data: base64,
            mimeType: file.type || "image/jpeg",
            previewUrl: dataUrl,
            name: file.name,
          });
          return;
        }

        ctx.drawImage(img, 0, 0, width, height);
        const compressedUrl = canvas.toDataURL("image/jpeg", 0.82);
        const base64 = compressedUrl.split(",")[1] ?? "";

        resolve({
          data: base64,
          mimeType: "image/jpeg",
          previewUrl: compressedUrl,
          name: file.name,
        });
      };

      img.src = dataUrl;
    };

    reader.readAsDataURL(file);
  });
}

const INITIAL_MESSAGES: ChatMessage[] = [
  {
    id: "welcome",
    role: "assistant",
    content:
      "안녕하세요! AI 가계부 챗봇입니다.\n지출 기록, 영수증 사진 업로드, 소비 통계 질문을 편하게 이용해 보세요.\n\n예시:\n• 오늘 편의점 삼각김밥 1,500원\n• 아래 사진 버튼으로 영수증 업로드\n• 이번 달에 총 지출은 얼마야?\n• 식비로 얼마나 쓰고 있어?",
    time: "",
  },
];

export default function Home() {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [isLoadingExpenses, setIsLoadingExpenses] = useState(true);
  const [isExpensesOpen, setIsExpensesOpen] = useState(true);
  const [selectedCategory, setSelectedCategory] =
    useState<CategoryFilter>("전체");
  const [messages, setMessages] = useState<ChatMessage[]>(INITIAL_MESSAGES);
  const [input, setInput] = useState("");
  const [attachedImage, setAttachedImage] = useState<AttachedImage | null>(
    null
  );
  const [isSending, setIsSending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let isMounted = true;

    async function fetchExpenses() {
      setIsLoadingExpenses(true);
      setErrorMessage(null);

      try {
        const supabase = getSupabaseClient();
        const { data, error } = await supabase
          .from("expenses")
          .select("id, created_at, date, amount, description, category")
          .order("created_at", { ascending: false });

        if (!isMounted) return;

        if (error) {
          setErrorMessage(`지출 내역을 불러오지 못했습니다: ${error.message}`);
        } else {
          setExpenses(data ?? []);
        }
      } catch (err) {
        if (!isMounted) return;
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Supabase 연결 중 오류가 발생했습니다."
        );
      }

      setIsLoadingExpenses(false);
    }

    fetchExpenses();

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isSending]);

  const handleDeleteExpense = async (id: number) => {
    setErrorMessage(null);

    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.from("expenses").delete().eq("id", id);

      if (error) {
        setErrorMessage(`삭제에 실패했습니다: ${error.message}`);
        return;
      }

      setExpenses((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "삭제 중 오류가 발생했습니다."
      );
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";

    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setErrorMessage("이미지 파일만 업로드할 수 있습니다.");
      return;
    }

    setErrorMessage(null);

    try {
      const compressed = await compressReceiptImage(file);
      setAttachedImage(compressed);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "영수증 이미지를 처리하지 못했습니다."
      );
    }
  };

  const handleSend = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    const trimmed = input.trim();
    if ((!trimmed && !attachedImage) || isSending) return;

    const currentImage = attachedImage;

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: trimmed || "영수증 사진 분석해 줘",
      time: getCurrentTimeString(),
      imagePreview: currentImage?.previewUrl,
    };

    const nextHistory = [...messages, userMsg]
      .filter((m) => m.id !== "welcome")
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setAttachedImage(null);
    setIsSending(true);
    setErrorMessage(null);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: trimmed,
          history: nextHistory.slice(0, -1),
          today: getTodayString(),
          image: currentImage
            ? {
                data: currentImage.data,
                mimeType: currentImage.mimeType,
              }
            : null,
        }),
      });

      const data = (await response.json()) as {
        reply?: string;
        savedExpenses?: Expense[];
        error?: string;
      };

      if (!response.ok) {
        throw new Error(data.error || "AI 응답을 받지 못했습니다.");
      }

      const savedRows = Array.isArray(data.savedExpenses)
        ? data.savedExpenses
        : [];

      if (savedRows.length > 0) {
        const orderedInserted = [...savedRows].reverse();
        setExpenses((prev) => [...orderedInserted, ...prev]);
      }

      const aiMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: data.reply || "처리를 완료했어요!",
        time: getCurrentTimeString(),
        savedCount: savedRows.length > 0 ? savedRows.length : undefined,
      };

      setMessages((prev) => [...prev, aiMsg]);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "메시지 전송 중 오류가 발생했습니다.";

      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: `죄송해요, 요청을 처리하지 못했습니다.\n(${msg})`,
          time: getCurrentTimeString(),
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const filteredExpenses =
    selectedCategory === "전체"
      ? expenses
      : expenses.filter(
          (item) => (item.category || "기타") === selectedCategory
        );

  const totalAmount = expenses.reduce((sum, item) => sum + item.amount, 0);
  const filteredTotalAmount = filteredExpenses.reduce(
    (sum, item) => sum + item.amount,
    0
  );

  return (
    <div className="flex h-[100dvh] w-full justify-center bg-violet-50/40 text-zinc-900 sm:p-4 dark:bg-zinc-950 dark:text-zinc-100">
      <div className="flex h-full w-full max-w-2xl flex-col overflow-hidden bg-white shadow-sm sm:rounded-3xl sm:border sm:border-violet-100 dark:bg-zinc-900 dark:sm:border-zinc-800">
        {/* 상단 헤더 */}
        <header className="flex shrink-0 items-center justify-between border-b border-violet-100/80 bg-white px-4 py-3.5 sm:px-6 sm:py-4 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-violet-100 text-sm font-bold text-violet-700 dark:bg-violet-950/80 dark:text-violet-300">
              AI
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-zinc-900 sm:text-xl dark:text-zinc-50">
                AI 가계부 챗봇
              </h1>
              <p className="text-xs text-zinc-400 dark:text-zinc-500">
                대화 · 영수증 인식으로 간편 기록
              </p>
            </div>
          </div>

          <div className="rounded-full bg-violet-50 px-3 py-1.5 text-xs font-semibold text-violet-700 sm:text-sm dark:bg-violet-950/60 dark:text-violet-300">
            총 {totalAmount.toLocaleString("ko-KR")}원
          </div>
        </header>

        {/* 대화 창 위: 저장된 지출 내역 카드 + 카테고리 필터 영역 */}
        <section className="shrink-0 border-b border-violet-100/80 bg-violet-50/30 px-4 py-3 sm:px-6 dark:border-zinc-800 dark:bg-zinc-900/70">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
                저장된 지출 내역
              </h2>
              <span className="rounded-full bg-violet-100/80 px-2 py-0.5 text-xs font-medium text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                {filteredExpenses.length}건
              </span>
              {selectedCategory !== "전체" && (
                <span className="text-xs font-semibold text-violet-600 dark:text-violet-400">
                  · {filteredTotalAmount.toLocaleString("ko-KR")}원
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setIsExpensesOpen((prev) => !prev)}
              className="cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium text-violet-600 transition hover:bg-violet-100/60 dark:text-violet-400 dark:hover:bg-violet-950/60"
            >
              {isExpensesOpen ? "접기" : "펼치기"}
            </button>
          </div>

          {/* 카테고리 필터 버튼 */}
          <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-0.5">
            {CATEGORY_FILTERS.map((cat) => {
              const isActive = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`shrink-0 cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition ${
                    isActive
                      ? "bg-violet-600 text-white shadow-2xs"
                      : "border border-violet-100 bg-white text-zinc-600 hover:border-violet-200 hover:text-violet-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-violet-800"
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>

          {errorMessage && (
            <div className="mt-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/50 dark:text-red-300">
              {errorMessage}
            </div>
          )}

          {isExpensesOpen && (
            <div className="mt-2.5 max-h-44 overflow-y-auto pr-0.5 sm:max-h-48">
              {isLoadingExpenses ? (
                <div className="rounded-2xl border border-violet-100/80 bg-white px-4 py-4 text-center text-xs text-zinc-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-500">
                  지출 내역을 불러오는 중...
                </div>
              ) : filteredExpenses.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-violet-200/80 bg-white/80 px-4 py-4 text-center text-xs text-zinc-400 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-500">
                  {selectedCategory === "전체"
                    ? "아직 저장된 지출 내역이 없습니다. 아래 채팅으로 입력하거나 영수증 사진을 올려보세요!"
                    : `'${selectedCategory}' 카테고리에 저장된 지출 내역이 없습니다.`}
                </div>
              ) : (
                <ul className="space-y-2">
                  {filteredExpenses.map((expense) => {
                    const categoryLabel = expense.category || "기타";
                    const badgeStyle =
                      CATEGORY_BADGE_STYLES[categoryLabel] ??
                      CATEGORY_BADGE_STYLES["기타"];

                    return (
                      <li
                        key={expense.id}
                        className="flex items-center justify-between gap-3 rounded-2xl border border-violet-100/80 bg-white px-4 py-3 shadow-2xs transition hover:border-violet-200 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-violet-900/60"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badgeStyle}`}
                            >
                              {categoryLabel}
                            </span>
                            <p className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                              {expense.description}
                            </p>
                          </div>
                          <p className="mt-1 text-xs text-zinc-400 dark:text-zinc-500">
                            {expense.date}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2.5">
                          <span className="text-sm font-bold text-violet-700 sm:text-base dark:text-violet-300">
                            -{expense.amount.toLocaleString("ko-KR")}원
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDeleteExpense(expense.id)}
                            aria-label="지출 삭제"
                            className="cursor-pointer rounded-lg px-2 py-1 text-xs text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                          >
                            삭제
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </section>

        {/* 중앙: 스크롤 가능한 대화 메시지 영역 */}
        <main className="flex-1 overflow-y-auto bg-zinc-50/70 px-4 py-5 sm:px-6 dark:bg-zinc-950/50">
          <div className="space-y-4">
            {messages.map((msg) => {
              const isUser = msg.role === "user";

              return (
                <div
                  key={msg.id}
                  className={`flex items-end gap-2 ${
                    isUser ? "justify-end" : "justify-start"
                  }`}
                >
                  {!isUser && (
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-violet-100 text-xs font-bold text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                      AI
                    </div>
                  )}

                  {isUser && msg.time && (
                    <span className="shrink-0 text-[11px] text-zinc-400 dark:text-zinc-500">
                      {msg.time}
                    </span>
                  )}

                  <div
                    className={`max-w-[78%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap shadow-2xs sm:max-w-[72%] sm:text-[15px] ${
                      isUser
                        ? "rounded-tr-sm bg-violet-600 text-white"
                        : "rounded-tl-sm border border-violet-100/80 bg-white text-zinc-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
                    }`}
                  >
                    {msg.imagePreview && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={msg.imagePreview}
                        alt="업로드한 영수증"
                        className="mb-2 max-h-52 w-full rounded-xl object-cover"
                      />
                    )}
                    <p>{msg.content}</p>
                    {msg.savedCount && (
                      <div className="mt-2 inline-flex items-center gap-1 rounded-full bg-violet-50 px-2.5 py-0.5 text-xs font-medium text-violet-700 dark:bg-violet-950/70 dark:text-violet-300">
                        ✓ 지출 {msg.savedCount}건 저장됨
                      </div>
                    )}
                  </div>

                  {!isUser && msg.time && (
                    <span className="shrink-0 text-[11px] text-zinc-400 dark:text-zinc-500">
                      {msg.time}
                    </span>
                  )}
                </div>
              );
            })}

            {isSending && (
              <div className="flex items-end gap-2">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-violet-100 text-xs font-bold text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                  AI
                </div>
                <div className="rounded-2xl rounded-tl-sm border border-violet-100/80 bg-white px-4 py-3 text-sm text-zinc-400 shadow-2xs dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-500">
                  분석하는 중...
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        </main>

        {/* 하단: 영수증 미리보기 + 메시지 입력 창 및 이미지 업로드/전송 버튼 */}
        <footer className="shrink-0 border-t border-violet-100/80 bg-white px-3 py-3 sm:px-5 sm:py-3.5 dark:border-zinc-800 dark:bg-zinc-900">
          {attachedImage && (
            <div className="mb-2.5 flex items-center justify-between gap-3 rounded-2xl border border-violet-200/80 bg-violet-50/70 px-3 py-2 dark:border-violet-900/60 dark:bg-violet-950/40">
              <div className="flex min-w-0 items-center gap-2.5">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={attachedImage.previewUrl}
                  alt="영수증 미리보기"
                  className="h-11 w-11 shrink-0 rounded-xl border border-violet-200 object-cover dark:border-violet-800"
                />
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-violet-900 dark:text-violet-200">
                    {attachedImage.name}
                  </p>
                  <p className="text-[11px] text-violet-600 dark:text-violet-400">
                    전송 버튼을 누르면 영수증을 자동 인식해요
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAttachedImage(null)}
                className="shrink-0 cursor-pointer rounded-lg px-2 py-1 text-xs font-medium text-violet-600 transition hover:bg-violet-100 dark:text-violet-300 dark:hover:bg-violet-900/50"
              >
                취소
              </button>
            </div>
          )}

          <form onSubmit={handleSend} className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isSending}
              aria-label="영수증 사진 업로드"
              title="영수증 사진 업로드"
              className="flex min-h-12 min-w-12 shrink-0 cursor-pointer items-center justify-center rounded-2xl border border-violet-200/80 bg-violet-50/70 text-violet-700 transition hover:bg-violet-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-violet-300 dark:hover:bg-zinc-700"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-5 w-5"
              >
                <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                <circle cx="12" cy="13" r="3" />
              </svg>
            </button>

            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                attachedImage
                  ? "추가 메모(선택) 또는 바로 전송..."
                  : "지출 내역이나 궁금한 점을 입력하세요..."
              }
              disabled={isSending}
              className="min-h-12 min-w-0 flex-1 rounded-2xl border border-violet-100 bg-zinc-50 px-4 py-3 text-base text-zinc-900 placeholder:text-zinc-400 outline-none transition focus:border-violet-400 focus:bg-white focus:ring-2 focus:ring-violet-500/15 disabled:opacity-60 sm:text-sm dark:border-zinc-700 dark:bg-zinc-800/70 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-violet-500 dark:focus:bg-zinc-800"
            />
            <button
              type="submit"
              disabled={isSending || (!input.trim() && !attachedImage)}
              className="min-h-12 shrink-0 cursor-pointer rounded-2xl bg-violet-600 px-5 py-3 text-base font-semibold text-white shadow-xs transition hover:bg-violet-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-violet-300 sm:px-6 sm:text-sm dark:disabled:bg-violet-900/50 dark:disabled:text-zinc-400"
            >
              전송
            </button>
          </form>
        </footer>
      </div>
    </div>
  );
}
