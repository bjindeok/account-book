import { GoogleGenerativeAI, type Part } from "@google/generative-ai";
import { NextResponse } from "next/server";
import { getSupabaseClient } from "@/lib/supabase";

export const CATEGORIES = ["식비", "교통", "쇼핑", "문화", "기타"] as const;
export type ExpenseCategory = (typeof CATEGORIES)[number];

interface ChatHistoryItem {
  role: "user" | "assistant";
  content: string;
}

interface ImagePayload {
  data: string;
  mimeType: string;
}

interface ParsedExpense {
  date: string;
  amount: number;
  description: string;
  category: ExpenseCategory;
}

interface ExpenseRow {
  id: number;
  created_at: string;
  date: string;
  amount: number;
  description: string;
  category: string | null;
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
    contents: string | Array<string | Part>;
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

      const result = await model.generateContent(options.contents);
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

function classifyIntent(
  message: string,
  hasImage: boolean
): "question" | "expense" {
  // 영수증 이미지가 첨부되어 있으면 항상 지출(영수증) 분석으로 처리
  if (hasImage) {
    return "expense";
  }

  if (QUESTION_PATTERN.test(message)) {
    return "question";
  }

  if (AMOUNT_PATTERN.test(message)) {
    return "expense";
  }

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

function normalizeCategory(value: unknown): ExpenseCategory {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if ((CATEGORIES as readonly string[]).includes(trimmed)) {
      return trimmed as ExpenseCategory;
    }
  }
  return "기타";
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
  const category = normalizeCategory(candidate.category);

  if (!date || !description || !Number.isFinite(amount) || amount <= 0) {
    return null;
  }

  return { date, amount, description, category };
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
      image?: ImagePayload | null;
    };

    const userMessage = body.message?.trim() ?? "";
    const image =
      body.image &&
      typeof body.image.data === "string" &&
      body.image.data.length > 0 &&
      typeof body.image.mimeType === "string" &&
      body.image.mimeType.startsWith("image/")
        ? body.image
        : null;

    if (!userMessage && !image) {
      return NextResponse.json(
        { error: "메시지 또는 영수증 이미지를 입력해 주세요." },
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

    const intent = classifyIntent(userMessage, Boolean(image));
    const genAI = new GoogleGenerativeAI(apiKey);

    const conversationText = recentHistory
      .map((item) =>
        item.role === "user" ? `사용자: ${item.content}` : `AI: ${item.content}`
      )
      .join("\n");

    const prompt = conversationText
      ? `이전 대화:\n${conversationText}\n\n사용자: ${userMessage || "(영수증 사진 업로드)"}`
      : `사용자: ${userMessage || "(영수증 사진 업로드)"}`;

    // 1) 통계/조회 질문 처리: Supabase에서 전체 지출 데이터를 모두 불러와 Gemini에게 전달
    if (intent === "question") {
      const supabase = getSupabaseClient();
      const { data: allExpenses, error: fetchError } = await supabase
        .from("expenses")
        .select("id, created_at, date, amount, description, category")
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
        ({ date, amount, description, category }) => ({
          date,
          amount,
          description,
          category: category || "기타",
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
        contents: prompt,
        systemInstruction: `당신은 친근하고 간결한 한국어 "AI 가계부 챗봇"입니다.
오늘 날짜는 ${today} (${dayOfWeek}요일)입니다.

아래는 Supabase에 저장된 사용자의 전체 지출 내역입니다 (총 ${compactExpenses.length}건, 전체 합계 ${totalAmount.toLocaleString("ko-KR")}원, 이번 달(${currentMonth}) 합계 ${thisMonthTotal.toLocaleString("ko-KR")}원):
${JSON.stringify(compactExpenses)}

답변 규칙:
1. 사용자의 통계/조회 질문(이번 달 총 지출, 가장 많이 쓴 항목, 어제/지난주 지출, 식비/교통/쇼핑/문화/기타 등 카테고리별 지출)에 대해 위 데이터를 정확히 계산해 답변하세요.
2. 카테고리 질문은 category 값과 description 내용을 함께 참고해 정확히 합산하세요.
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

    // 2) 지출 입력 및 영수증 이미지 분석 처리
    const contents: string | Array<string | Part> = image
      ? [
          {
            inlineData: {
              data: image.data,
              mimeType: image.mimeType,
            },
          },
          userMessage
            ? `첨부된 영수증 사진과 아래 사용자 메시지를 함께 분석해 날짜, 총 결제 금액, 가게 이름(내용), 카테고리를 추출해 주세요.\n${prompt}`
            : `첨부된 영수증 사진을 분석해 결제 날짜, 총 결제 금액, 가게 이름(내용), 카테고리를 추출해 주세요.`,
        ]
      : prompt;

    const { text: rawText, model: usedModel } = await generateWithFallback(
      genAI,
      {
        contents,
        responseMimeType: "application/json",
        systemInstruction: `당신은 친절하고 정확한 한국어 "AI 가계부 챗봇"입니다.
오늘 날짜는 ${today} (${dayOfWeek}요일)입니다.

지출 및 영수증 분석 규칙:
1. 사용자가 자연어로 지출을 입력하거나 **영수증 사진**을 업로드하면 날짜(date), 금액(amount), 내용(description), 카테고리(category)를 추출해 expenses 배열에 담아주세요.
   - date: "YYYY-MM-DD" 형식 ("오늘", "어제", "그저께" 등은 오늘 날짜 ${today} 기준으로 정확히 계산. 영수증에 결제 날짜가 보이면 그 날짜를 사용하고, 영수증에서 날짜가 잘 보이지 않으면 ${today} 사용)
   - amount: 원 단위 양의 정수 (영수증의 경우 개별 품목이 아닌 최종 합계/총 결제 금액 사용, 예: 1500)
   - description: 텍스트 입력은 장소/품목(예: "편의점/삼각김밥"), 영수증은 가게 이름 중심으로 간결하게 정리(예: "스타벅스 강남점", "GS25")
   - category: 반드시 다음 5가지 중 하나만 선택: "식비", "교통", "쇼핑", "문화", "기타"
     * 식비: 음식점, 카페, 편의점 음식/음료, 배달, 마트 식재료 등
     * 교통: 버스, 지하철, 택시, 주유, 주차, 기차/항공 등
     * 쇼핑: 의류, 생필품, 전자기기, 온라인 쇼핑, 화장품 등
     * 문화: 영화, 공연, 도서, 전시, OTT, 게임, 취미/여가 등
     * 기타: 위 4가지에 해당하지 않는 지출
2. **오류 처리 (누락 정보 재질문)**:
   - 텍스트 입력에서 금액이나 날짜를 파악할 수 없거나, 영수증 이미지가 흐려서 금액을 도저히 읽을 수 없다면 expenses는 반드시 빈 배열 []로 두고, 부족한 정보를 친절하게 다시 물어보세요.
   - 이전 대화에서 누락된 정보를 사용자가 보충해 답변하면 이전 대화 맥락과 합쳐 완성된 지출 정보를 expenses에 담아주세요.
3. 지출을 성공적으로 추출한 경우, reply는 예시처럼 날짜·내용·금액·카테고리를 포함해 친절하고 간단하게 작성하세요.
   - 예시: "12월 25일에 편의점/삼각김밥 1,500원 (식비) 저장했어요!"
   - 영수증 예시: "영수증을 확인했어요! 12월 26일에 스타벅스 강남점 5,800원 (식비) 저장했어요!"

반드시 아래 JSON 형식으로만 응답하세요:
{
  "reply": "사용자에게 보여줄 한국어 답변",
  "expenses": [
    { "date": "2026-12-25", "amount": 1500, "description": "편의점/삼각김밥", "category": "식비" }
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
        : "메시지를 확인했어요! 날짜와 금액을 포함해 지출 내역을 알려주시거나 영수증 사진을 올려주세요.";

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
        .select("id, created_at, date, amount, description, category");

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
