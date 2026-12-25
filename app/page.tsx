"use client";

import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { getSupabaseClient } from "@/lib/supabase";

interface Expense {
  id: number;
  created_at: string;
  date: string;
  amount: number;
  description: string;
}

function getTodayString() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const emptySubscribe = () => () => {};

export default function Home() {
  const today = useSyncExternalStore(emptySubscribe, getTodayString, () => "");
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const date = selectedDate ?? today;
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;

    async function fetchExpenses() {
      setIsLoading(true);
      setErrorMessage(null);

      try {
        const supabase = getSupabaseClient();
        const { data, error } = await supabase
          .from("expenses")
          .select("id, created_at, date, amount, description")
          .order("created_at", { ascending: false });

        if (!isMounted) return;

        if (error) {
          setErrorMessage(`데이터를 불러오지 못했습니다: ${error.message}`);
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

      setIsLoading(false);
    }

    fetchExpenses();

    return () => {
      isMounted = false;
    };
  }, []);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    const parsedAmount = Number(amount);
    if (!date || !description.trim() || !parsedAmount || parsedAmount <= 0) {
      return;
    }

    setIsSaving(true);
    setErrorMessage(null);

    try {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase
        .from("expenses")
        .insert({
          date,
          amount: parsedAmount,
          description: description.trim(),
        })
        .select("id, created_at, date, amount, description")
        .single();

      if (error) {
        setErrorMessage(`저장에 실패했습니다: ${error.message}`);
      } else if (data) {
        setExpenses((prev) => [data, ...prev]);
        setAmount("");
        setDescription("");
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "저장 중 오류가 발생했습니다."
      );
    }

    setIsSaving(false);
  };

  const handleDelete = async (id: number) => {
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
        err instanceof Error
          ? err.message
          : "삭제 중 오류가 발생했습니다."
      );
    }
  };

  const totalAmount = expenses.reduce((sum, item) => sum + item.amount, 0);

  return (
    <div className="min-h-screen w-full bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <div className="mx-auto flex w-full max-w-xl flex-col px-4 py-8 sm:px-6 sm:py-16">
        <header className="mb-8 text-center sm:mb-10">
          <div className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3.5 py-1.5 text-sm font-medium text-zinc-600 shadow-xs sm:px-3 sm:py-1 sm:text-xs dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
            <span className="h-2 w-2 rounded-full bg-emerald-500 sm:h-1.5 sm:w-1.5" />
            스마트 지출 관리
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-zinc-900 sm:text-4xl dark:text-zinc-50">
            나의 AI 가계부
          </h1>
          <p className="mt-2.5 text-base text-zinc-500 sm:mt-2 sm:text-sm dark:text-zinc-400">
            오늘의 지출 내역을 간편하게 기록해보세요.
          </p>
        </header>

        <main className="w-full space-y-7 sm:space-y-6">
          <section className="w-full rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-sm sm:p-8 dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="mb-6 text-xl font-semibold text-zinc-900 sm:text-lg dark:text-zinc-100">
              지출 내역 입력
            </h2>

            <form onSubmit={handleSubmit} className="space-y-6 sm:space-y-5">
              <div className="space-y-2.5 sm:space-y-2">
                <label
                  htmlFor="date"
                  className="block text-base font-medium text-zinc-700 sm:text-sm dark:text-zinc-300"
                >
                  날짜
                </label>
                <input
                  id="date"
                  type="date"
                  value={date}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  required
                  className="block min-h-13 w-full min-w-0 max-w-full appearance-none rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3.5 text-base text-zinc-900 outline-none transition focus:border-zinc-900 focus:bg-white focus:ring-2 focus:ring-zinc-900/10 sm:min-h-11 sm:py-3 sm:text-sm dark:border-zinc-700 dark:bg-zinc-800/60 dark:text-zinc-100 dark:focus:border-zinc-400 dark:focus:bg-zinc-800 dark:focus:ring-zinc-400/20"
                />
              </div>

              <div className="space-y-2.5 sm:space-y-2">
                <label
                  htmlFor="amount"
                  className="block text-base font-medium text-zinc-700 sm:text-sm dark:text-zinc-300"
                >
                  금액
                </label>
                <div className="relative">
                  <input
                    id="amount"
                    type="number"
                    inputMode="numeric"
                    min="1"
                    step="1"
                    placeholder="0"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    required
                    className="min-h-13 w-full rounded-xl border border-zinc-200 bg-zinc-50 py-3.5 pr-12 pl-4 text-base text-zinc-900 outline-none transition focus:border-zinc-900 focus:bg-white focus:ring-2 focus:ring-zinc-900/10 sm:min-h-11 sm:py-3 sm:pr-10 sm:text-sm dark:border-zinc-700 dark:bg-zinc-800/60 dark:text-zinc-100 dark:focus:border-zinc-400 dark:focus:bg-zinc-800 dark:focus:ring-zinc-400/20"
                  />
                  <span className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-base font-medium text-zinc-400 sm:text-sm">
                    원
                  </span>
                </div>
              </div>

              <div className="space-y-2.5 sm:space-y-2">
                <label
                  htmlFor="description"
                  className="block text-base font-medium text-zinc-700 sm:text-sm dark:text-zinc-300"
                >
                  내용
                </label>
                <input
                  id="description"
                  type="text"
                  placeholder="예: 점심 식사, 커피, 교통비"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  required
                  className="min-h-13 w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3.5 text-base text-zinc-900 placeholder:text-zinc-400 outline-none transition focus:border-zinc-900 focus:bg-white focus:ring-2 focus:ring-zinc-900/10 sm:min-h-11 sm:py-3 sm:text-sm dark:border-zinc-700 dark:bg-zinc-800/60 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-zinc-400 dark:focus:bg-zinc-800 dark:focus:ring-zinc-400/20"
                />
              </div>

              <button
                type="submit"
                disabled={isSaving}
                className="min-h-14 w-full cursor-pointer rounded-xl bg-zinc-900 px-5 py-4 text-base font-semibold text-white shadow-xs transition hover:bg-zinc-800 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-12 sm:py-3.5 sm:text-sm dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
              >
                {isSaving ? "저장 중..." : "저장하기"}
              </button>
            </form>
          </section>

          {errorMessage && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3.5 text-base text-red-700 sm:py-3 sm:text-sm dark:border-red-900/50 dark:bg-red-950/50 dark:text-red-300">
              {errorMessage}
            </div>
          )}

          <section className="w-full space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <h2 className="text-lg font-semibold text-zinc-900 sm:text-base dark:text-zinc-100">
                최근 지출 내역
              </h2>
              <span className="text-base font-semibold text-zinc-900 sm:text-sm dark:text-zinc-100">
                총 {totalAmount.toLocaleString("ko-KR")}원
              </span>
            </div>

            {isLoading ? (
              <div className="rounded-2xl border border-zinc-200/80 bg-white p-8 text-center text-base text-zinc-400 shadow-sm sm:text-sm dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-500">
                지출 내역을 불러오는 중...
              </div>
            ) : expenses.length === 0 ? (
              <div className="rounded-2xl border border-zinc-200/80 bg-white p-8 text-center text-base text-zinc-400 shadow-sm sm:text-sm dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-500">
                아직 저장된 지출 내역이 없습니다.
              </div>
            ) : (
              <ul className="space-y-3.5 sm:space-y-3">
                {expenses.map((expense) => (
                  <li
                    key={expense.id}
                    className="flex flex-col gap-3 rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-xs transition hover:border-zinc-300 sm:flex-row sm:items-center sm:justify-between sm:gap-4 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-700"
                  >
                    <div className="min-w-0">
                      <p className="break-words text-base font-semibold text-zinc-900 sm:truncate sm:text-sm dark:text-zinc-100">
                        {expense.description}
                      </p>
                      <p className="mt-1 text-sm text-zinc-400 sm:text-xs dark:text-zinc-500">
                        {expense.date}
                      </p>
                    </div>
                    <div className="flex items-center justify-between gap-3 border-t border-zinc-100 pt-3 sm:shrink-0 sm:justify-end sm:border-t-0 sm:pt-0 dark:border-zinc-800">
                      <span className="text-lg font-bold text-zinc-900 sm:text-base dark:text-zinc-100">
                        -{expense.amount.toLocaleString("ko-KR")}원
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDelete(expense.id)}
                        aria-label="삭제"
                        className="min-h-10 min-w-13 cursor-pointer rounded-xl bg-zinc-100 px-3.5 py-2 text-sm font-medium text-zinc-600 transition hover:bg-zinc-200 hover:text-zinc-900 sm:min-h-8 sm:min-w-0 sm:rounded-lg sm:bg-transparent sm:px-2.5 sm:py-1 sm:text-xs sm:text-zinc-400 sm:hover:bg-zinc-100 sm:hover:text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700 dark:sm:bg-transparent dark:sm:text-zinc-400 dark:sm:hover:bg-zinc-800 dark:sm:hover:text-zinc-200"
                      >
                        삭제
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </main>
      </div>
    </div>
  );
}
