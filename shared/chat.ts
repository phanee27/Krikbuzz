export const chatLimit = 280
export const historyLimit = 50

export type ChatMessage = {
  id: number
  matchId: string
  userId: string
  name: string
  text: string
  time: number
}

export type ChatEvent = { type: 'chat'; message: ChatMessage }
