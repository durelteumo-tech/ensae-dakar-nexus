import { NextResponse } from "next/server";
import { GoogleGenAI, Type } from "@google/genai";

interface FlashcardItem {
  id: string;
  front: string;
  back: string;
}

function buildLocalFlashcards(ctx: string, docName: string): FlashcardItem[] {
  const clean = ctx.trim();
  const sentences = clean
    .replace(/\r?\n+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 40 && s.length <= 240);

  if (sentences.length > 0) {
    return sentences.slice(0, 6).map((sentence, idx) => {
      const colonIdx = sentence.indexOf(":");
      if (colonIdx > 8 && colonIdx < 70) {
        return {
          id: `fc-local-${Date.now()}-${idx}`,
          front: sentence.slice(0, colonIdx).trim(),
          back: sentence.slice(colonIdx + 1).trim(),
        };
      }
      const words = sentence.split(/\s+/);
      const keyWord =
        words.find((w) => w.length >= 7 && /^[a-zA-ZÀ-ÖØ-öø-ÿ-]+$/.test(w)) ??
        words[Math.floor(words.length / 2)];
      return {
        id: `fc-local-${Date.now()}-${idx}`,
        front: `Notion clé #${idx + 1} (${keyWord.replace(/[.,;!?]/g, "")}) : que précise le document ?`,
        back: sentence,
      };
    });
  }

  return [
    {
      id: `fc-default-1`,
      front: `Objectif principal de ${docName}`,
      back: "Importez un document PDF, R, Python ou texte pour générer automatiquement des flashcards à partir de son contenu réel.",
    },
  ];
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      mode?: "reader" | "plan" | "flashcards" | "summary";
      context?: string;
      documentName?: string;
      question?: string;
      brief?: string;
      members?: string[];
      apiKey?: string;
    };

    const apiKey = body.apiKey?.trim() || process.env.GEMINI_API_KEY?.trim();
    const mode = body.mode ?? "reader";
    const docName = body.documentName?.trim() || "Document ENSAE";

    if (apiKey && apiKey.length > 10) {
      try {
        const ai = new GoogleGenAI({ apiKey });

        if (mode === "flashcards") {
          const ctx = (body.context ?? "").slice(0, 14000);
          const prompt = ctx
            ? `Tu es un tuteur académique à l'ENSAE Dakar. À partir uniquement du document ci-dessous, crée 6 flashcards de révision en français (recto court et précis, verso clair et complet).\n\nDocument :\n"""\n${ctx}\n"""`
            : `Tu es un tuteur académique à l'ENSAE Dakar. Crée 6 flashcards de révision en français sur le sujet "${docName}".`;

          const response = await ai.models.generateContent({
            model: "gemini-2.5-flash",
            contents: prompt,
            config: {
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    front: { type: Type.STRING },
                    back: { type: Type.STRING },
                  },
                  required: ["front", "back"],
                },
              },
            },
          });

          const parsed = JSON.parse(response.text ?? "[]") as Array<{
            front: string;
            back: string;
          }>;
          if (Array.isArray(parsed) && parsed.length > 0) {
            return NextResponse.json({
              source: "gemini-ai",
              flashcards: parsed.slice(0, 8).map((c, idx) => ({
                id: `fc-ai-${Date.now()}-${idx}`,
                front: c.front,
                back: c.back,
              })),
            });
          }
        } else {
          let prompt = "";
          if (mode === "reader") {
            const ctx = (body.context ?? "").slice(0, 14000);
            const q =
              body.question?.trim() || "Résume les points clés du document.";
            prompt = `Tu es un tuteur académique à l'ENSAE Dakar. Réponds précisément en français en t'appuyant uniquement sur le document fourni.\n\nDocument :\n"""\n${ctx}\n"""\n\nQuestion de l'étudiant : ${q}`;
          } else if (mode === "summary") {
            const ctx = (body.context ?? "").slice(0, 15000);
            prompt = ctx
              ? `Tu es un tuteur académique à l'ENSAE Dakar. Rédige un résumé structuré et clair en français du document ci-dessous avec : 1) Idée générale, 2) Points clés à retenir, 3) Définitions ou formules importantes.\n\nDocument :\n"""\n${ctx}\n"""`
              : `Tu es un tuteur académique à l'ENSAE Dakar. Rédige une fiche de synthèse structurée en français sur le thème "${docName}".`;
          } else {
            const brief = (body.brief ?? "").slice(0, 8000);
            const members =
              (body.members ?? []).join(", ") || "Équipe projet ENSAE";
            prompt = `Tu es chef de projet académique à l'ENSAE Dakar. Découpe ce sujet en 5 à 7 sous-tâches concrètes, ordonnées chronologiquement, avec un livrable clair et une suggestion d'attribution parmi : ${members}.\n\nÉnoncé :\n"""\n${brief}\n"""`;
          }

          const response = await ai.models.generateContent({
            model: "gemini-2.5-flash",
            contents: prompt,
          });

          if (response.text) {
            return NextResponse.json({
              source: "gemini-ai",
              text: response.text,
            });
          }
        }
      } catch (aiError) {
        console.error("Gemini AI tools fallback triggered:", aiError);
      }
    }

    if (mode === "flashcards") {
      return NextResponse.json({
        source: "local",
        flashcards: buildLocalFlashcards(body.context ?? "", docName),
      });
    }

    if (mode === "summary") {
      const ctx = (body.context ?? "").trim();
      const sentences = ctx
        .replace(/\r?\n+/g, " ")
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 35);

      const summary =
        sentences.length > 0
          ? [
              `Résumé structuré (${ctx.length.toLocaleString("fr-FR")} caractères analysés) :`,
              "",
              "Idée générale :",
              `• ${sentences[0]}`,
              "",
              "Points clés à retenir :",
              ...sentences.slice(1, 6).map((s) => `• ${s}`),
            ].join("\n")
          : "Importez un document PDF, R, Python ou texte pour générer automatiquement son résumé structuré.";
      return NextResponse.json({ source: "local", text: summary });
    }

    // Graceful local fallback when no Gemini key is configured or API fails
    if (mode === "reader") {
      const ctx = (body.context ?? "").trim();
      const q = (body.question ?? "").trim();
      const keywords = q
        .toLowerCase()
        .split(/[^a-zà-öø-ÿ0-9]+/i)
        .filter((w) => w.length >= 4);

      const sentences = ctx
        .replace(/\r?\n+/g, " ")
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 30);

      const scored = sentences
        .map((s) => {
          const lower = s.toLowerCase();
          const score = keywords.reduce(
            (acc, kw) => (lower.includes(kw) ? acc + 1 : acc),
            0
          );
          return { s, score };
        })
        .sort((a, b) => b.score - a.score);

      const bestMatches = scored
        .filter((item) => item.score > 0)
        .slice(0, 4)
        .map((item) => item.s);

      const fallbackLines =
        bestMatches.length > 0
          ? bestMatches
          : sentences.slice(0, 4);

      const summary =
        fallbackLines.length > 0
          ? `Extraits pertinents du document (${ctx.length} caractères) :\n• ${fallbackLines.join("\n• ")}`
          : "Collez un extrait ou importez un PDF pour l'analyser.";
      return NextResponse.json({ source: "local", text: summary });
    }

    const members = body.members?.length ? body.members : ["Membre 1", "Membre 2"];
    const planText = [
      `Plan d'action suggéré (${members.join(", ")}) :`,
      `1. Cadrage & revue bibliographique — ${members[0]}`,
      `2. Collecte et nettoyage des données (R / Python) — ${members[members.length > 1 ? 1 : 0]}`,
      `3. Modélisation statistique / économétrique & tests d'hypothèses — ${members[0]}`,
      `4. Rédaction du rapport LaTeX / Quarto & visualisations — ${members[members.length > 1 ? 1 : 0]}`,
      `5. Préparation des slides et soutenance blanche — Toute l'équipe`,
    ].join("\n");

    return NextResponse.json({ source: "local", text: planText });
  } catch {
    return NextResponse.json(
      { error: "Erreur lors du traitement par l'assistant IA." },
      { status: 500 }
    );
  }
}
