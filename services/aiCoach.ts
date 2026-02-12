
import { GoogleGenAI } from "@google/genai";
import { BoardState, PieceColor, Move } from "../types";

/**
 * Neon Mind AI Engine
 * Utiliza Gemini 3 Pro para análise estratégica profunda do tabuleiro de damas.
 */
export const getAiHint = async (board: BoardState, turn: PieceColor, possibleMoves: Move[]): Promise<string> => {
  // Inicialização conforme diretrizes do @google/genai
  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
  
  const boardStr = board.map((row, rIdx) => 
    `${8-rIdx} | ` + row.map(p => p ? `${p.color === 'WHITE' ? 'W' : 'R'}${p.type === 'KING' ? 'K' : 'M'}` : '..').join(' ')
  ).join('\n') + "\n    A  B  C  D  E  F  G  H";

  const movesStr = possibleMoves.map((m, i) => 
    `${i}: ${String.fromCharCode(97 + m.from.c)}${8 - m.from.r} para ${String.fromCharCode(97 + m.to.c)}${8 - m.to.r}`
  ).join(', ');

  const userPrompt = `Tabuleiro Atual:\n${boardStr}\n\nTurno: ${turn === 'WHITE' ? 'BRANCAS' : 'VERMELHAS'}.\nMovimentos possíveis: ${movesStr}.`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3-pro-preview',
      contents: userPrompt,
      config: {
        systemInstruction: "Você é o 'Neon Mind', um mestre internacional de damas brasileiras e especialista em teoria de jogos. Sua missão é analisar a posição fornecida e recomendar o melhor lance. Explique de forma tática (ex: 'Isso força uma troca favorável' ou 'Controla o centro'). Use um estilo futurista cyberpunk, mantenha o texto conciso e em português.",
        temperature: 0.8,
        topK: 64,
        topP: 0.95,
      }
    });
    
    return response.text || "A análise do Neon Mind falhou. Re-escaneando tabuleiro...";
  } catch (error) {
    console.error("Erro na inteligência Neon Mind:", error);
    return "Falha na conexão com a consciência Neon. Verifique se a API Key do Google GenAI está ativa.";
  }
};
