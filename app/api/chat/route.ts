import { GoogleGenerativeAI } from "@google/generative-ai";
import { NextResponse } from "next/server";
import { getSupabaseClient } from "@/lib/supabase";

interface ChatHistoryItem {
  role: "user" | "assistant";
  content: string;
}

interface ParsedExpense {
  date: string;
  amount: number;
  description: string;
}

interface ExpenseRow {
  id: number;
  created_at: string;
  date: string;
  amount: number;
  description: string;
}

interface GeminiResponsePayload {
  reply?: unknown;
  expenses?: unknown;
  expense?: unknown;
}

const GEMINI_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
  "gemini-helium",
] as const;

const MODEL_LABELS: Record<(typeof GEMINI_MODELS)[number], string> = {
  "gemini-3.5-flash-lite": "3.5-flash-lite",
  "gemini-3.8-flash": "3.8-flash",
  "gemini-helium": "helium",
};

function withModelLabel(reply: string, model: (typeof GEMINI_MODELS)[number]) {
  return `${reply} (${MODEL_LABELS[model]})`;
}

async function generateWithFallback(
  genAI: GoogleGenerativeAI,
  options: {
    systemInstruction: string;
    prompt: string;
    responseMimeType?: string;
  }
) {
  let lastError: unknown = null;

  for (const modelName of GEMINI_MODELS) {
    try {
      const model = genAI.getGenerativeModel({
        model: modelName,
        ...(options.responseMimeType
          ? { generationConfig: { responseMimeType: options.responseMimeType } }
          : {}),
        systemInstruction: options.systemInstruction,
      });

      const result = await model.generateContent(options.prompt);
      return { text: result.response.text(), model: modelName };
    } catch (error) {
      console.warn(
        `Gemini model "${modelName}" failed, trying next fallback...`,
        error
      );
      lastError = error;
    }
  }

  throw lastError ?? new Error("모든 Gemini 모델 호출에 실패했습니다.");
}

const QUESTION_PATTERN =
  /(얼마|얼마나|뭐|무엇|어떻게|몇|언제|어디|가장|제일|총\s*지출|합계|통계|요약|분석|알려줘|보여줘|샀더라|썼더라|썼지|썼어|쓰고\s*있|\?)/;

const AMOUNT_PATTERN =
  /(\d[\d,]*\s*원|\d+\s*(?:만|천|백)\s*원?|\b\d{3,}\b)/;

function classifyIntent(message: string): "question" | "expense" {
  const hasQuestion = QUESTION_PATTERN.test(message);
  const hasAmount = AMOUNT_PATTERN.test(message);

  // 의문사/질문 표현이 있으면 통계·조회 질문으로 처리
  if (hasQuestion) {
    return "question";
  }

  // 금액이 포함되어 있으면 지출 입력으로 처리
  if (hasAmount) {
    return "expense";
  }

  // 금액도 의문사도 없는 경우(예: "삼각김밥 사먹었어")는 지출 입력 흐름에서 누락 정보 재질문
  return "expense";
}

function getFallbackToday() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getDayOfWeekKorean(dateStr: string) {
  const days = ["일", "월", "화", "수", "목", "금", "토"];
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return days[date.getDay()] ?? "";
}

function parseExpenseItem(item: unknown): ParsedExpense | null {
  if (!item || typeof item !== "object") return null;

  const candidate = item as Record<string, unknown>;
  const date =
    typeof candidate.date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(candidate.date.trim())
      ? candidate.date.trim()
      : "";
  const rawAmount =
    typeof candidate.amount === "string"
      ? candidate.amount.replaceAll(",", "").replace(/[^0-9.-]/g, "")
      : candidate.amount;
  const amount = Math.round(Number(rawAmount));
  const description =
    typeof candidate.description === "string"
      ? candidate.description.trim()
      : "";

  if (!date || !description || !Number.isFinite(amount) || amount <= 0) {
    return null;
  }

  return { date, amount, description };
}

export async function POST(request: Request) {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "GEMINI_API_KEY 환경 변수가 설정되지 않았습니다." },
        { status: 500 }
      );
    }

    const body = (await request.json()) as {
      message?: string;
      history?: ChatHistoryItem[];
      today?: string;
    };

    const userMessage = body.message?.trim();
    if (!userMessage) {
      return NextResponse.json(
        { error: "메시지를 입력해 주세요." },
        { status: 400 }
      );
    }

    const today =
      typeof body.today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.today)
        ? body.today
        : getFallbackToday();

    const dayOfWeek = getDayOfWeekKorean(today);
    const recentHistory = Array.isArray(body.history)
      ? body.history.slice(-10)
      : [];

    const intent = classifyIntent(userMessage);
    const genAI = new GoogleGenerativeAI(apiKey);

    const conversationText = recentHistory
      .map((item) =>
        item.role === "user" ? `사용자: ${item.content}` : `AI: ${item.content}`
      )
      .join("\n");

    const prompt = conversationText
      ? `이전 대화:\n${conversationText}\n\n사용자: ${userMessage}`
      : `사용자: ${userMessage}`;

    // 1) 통계/조회 질문 처리: Supabase에서 전체 지출 데이터를 모두 불러와 Gemini에게 전달
    if (intent === "question") {
      const supabase = getSupabaseClient();
      const { data: allExpenses, error: fetchError } = await supabase
        .from("expenses")
        .select("id, created_at, date, amount, description")
        .order("date", { ascending: false })
        .order("created_at", { ascending: false });

      if (fetchError) {
        return NextResponse.json(
          {
            error: `지출 데이터를 불러오지 못했습니다: ${fetchError.message}`,
          },
          { status: 500 }
        );
      }

      const expenseList: ExpenseRow[] = allExpenses ?? [];
      const compactExpenses = expenseList.map(
        ({ date, amount, description }) => ({
          date,
          amount,
          description,
        })
      );

      const totalAmount = compactExpenses.reduce(
        (sum, item) => sum + item.amount,
        0
      );
      const currentMonth = today.slice(0, 7);
      const thisMonthTotal = compactExpenses
        .filter((item) => item.date.startsWith(currentMonth))
        .reduce((sum, item) => sum + item.amount, 0);

      const { text, model: usedModel } = await generateWithFallback(genAI, {
        prompt,
        systemInstruction: `당신은 친근하고 간결한 한국어 "AI 가계부 챗봇"입니다.
오늘 날짜는 ${today} (${dayOfWeek}요일)입니다.

아래는 Supabase에 저장된 사용자의 전체 지출 내역입니다 (총 ${compactExpenses.length}건, 전체 합계 ${totalAmount.toLocaleString("ko-KR")}원, 이번 달(${currentMonth}) 합계 ${thisMonthTotal.toLocaleString("ko-KR")}원):
${JSON.stringify(compactExpenses)}

답변 규칙:
1. 사용자의 통계/조회 질문(이번 달 총 지출, 가장 많이 쓴 항목, 어제/지난주 지출, 식비 등 카테고리별 지출 등)에 대해 위 데이터를 정확히 계산해 답변하세요.
2. 카테고리 질문(예: 식비, 카페, 교통비 등)은 description 내용을 보고 합리적으로 분류해 합산하세요.
3. 날짜 기준("어제", "지난주", "이번 달" 등)은 오늘 날짜 ${today} (${dayOfWeek}요일) 기준으로 정확히 계산하세요.
4. 해당하는 지출 내역이 없으면 없다고 친근하게 알려주세요.
5. **응답은 자연스럽고 친근하지만 간단하게**(핵심만 1~3문장, 금액은 1,500원처럼 쉼표 포함) 작성하세요. 마크다운 기호(** 등)는 쓰지 마세요.`,
      });

      const reply =
        text.trim() ||
        "지출 내역을 확인해 봤는데, 다시 한번 질문해 주실래요?";

      return NextResponse.json({
        intent: "question",
        model: usedModel,
        reply: withModelLabel(reply, usedModel),
        expenses: [],
        savedExpenses: [],
      });
    }

    // 2) 지출 입력 처리: Gemini가 날짜/금액/내용을 추출하고 Supabase에 자동 저장
    const { text: rawText, model: usedModel } = await generateWithFallback(
      genAI,
      {
        prompt,
        responseMimeType: "application/json",
        systemInstruction: `당신은 친절하고 정확한 한국어 "AI 가계부 챗봇"입니다.
오늘 날짜는 ${today} (${dayOfWeek}요일)입니다.

지출 분석 및 응답 규칙:
1. 사용자가 자연어로 지출 내역을 말하면(예: "오늘 점심에 배가 너무 고파서 편의점에서 삼각김밥을 1500원을 주고 사먹었어"), 날짜(date), 금액(amount), 내용(description)을 추출해 expenses 배열에 담아주세요.
   - date: "YYYY-MM-DD" 형식 ("오늘", "어제", "그저께" 등은 오늘 날짜 ${today} 기준으로 정확히 계산)
   - amount: 원 단위 양의 정수 (예: 1500)
   - description: 장소/품목이 잘 드러나게 간결히 정리 (예: "편의점/삼각김밥")
2. **오류 처리 (누락 정보 재질문)**:
   - 지출을 기록하려는 의도인데 **금액**을 파악할 수 없다면 expenses는 반드시 빈 배열 []로 두고, 얼마를 지출했는지 친절하게 다시 물어보세요.
   - 지출을 기록하려는 의도인데 **날짜**가 모호하거나("저번에", "얼마 전에" 등) 파악할 수 없다면 expenses는 반드시 빈 배열 []로 두고, 언제 지출한 내역인지 다시 물어보세요.
   - 사용자가 이전 대화에서 누락된 날짜나 금액을 보충해 답변하면, 이전 대화 맥락과 합쳐 완성된 지출 정보를 expenses에 담아주세요.
3. 지출을 성공적으로 추출한 경우, reply는 예시처럼 친절하고 간단하게 작성하세요.
   - 예시: "12월 25일에 편의점/삼각김밥 1,500원 저장했어요!"

반드시 아래 JSON 형식으로만 응답하세요:
{
  "reply": "사용자에게 보여줄 한국어 답변",
  "expenses": [
    { "date": "2026-12-25", "amount": 1500, "description": "편의점/삼각김밥" }
  ]
}`,
      }
    );

    let parsed: GeminiResponsePayload;
    try {
      parsed = JSON.parse(rawText) as GeminiResponsePayload;
    } catch {
      parsed = { reply: rawText, expenses: [] };
    }

    const reply =
      typeof parsed.reply === "string" && parsed.reply.trim()
        ? parsed.reply.trim()
        : "메시지를 확인했어요! 날짜와 금액을 포함해 지출 내역을 알려주시면 저장해 드릴게요.";

    const rawExpenseList = Array.isArray(parsed.expenses)
      ? parsed.expenses
      : parsed.expense
        ? [parsed.expense]
        : [];

    const validExpenses = rawExpenseList
      .map(parseExpenseItem)
      .filter((item): item is ParsedExpense => item !== null);

    let savedExpenses: ExpenseRow[] = [];

    if (validExpenses.length > 0) {
      const supabase = getSupabaseClient();
      const { data: insertedRows, error: insertError } = await supabase
        .from("expenses")
        .insert(validExpenses)
        .select("id, created_at, date, amount, description");

      if (insertError) {
        return NextResponse.json(
          {
            error: `지출 내역을 Supabase에 저장하지 못했습니다: ${insertError.message}`,
          },
          { status: 500 }
        );
      }

      savedExpenses = insertedRows ?? [];
    }

    return NextResponse.json({
      intent: "expense",
      model: usedModel,
      reply: withModelLabel(reply, usedModel),
      expenses: validExpenses,
      savedExpenses,
    });
  } catch (error) {
    console.error("Gemini chat API error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? `AI 처리 중 오류가 발생했습니다: ${error.message}`
            : "AI 처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.",
      },
      { status: 500 }
    );
  }
}
