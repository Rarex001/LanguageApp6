import { NextRequest, NextResponse } from 'next/server'

// Simple French POS rules as fallback
function guessPosFromWord(word: string): string {
  const w = word.toLowerCase()
  // Common French verb endings
  if (/^(être|avoir|faire|aller|venir|voir|savoir|pouvoir|vouloir|devoir|dire|prendre|donner|trouver|falloir|partir|mettre|passer|sembler|rester|suivre|croire|tenir|parler|aimer|manger|finir|sortir|entrer|rentrer|tomber|naître|vivre|mourir|connaître|comprendre|attendre|répondre|perdre|sentir|servir|lire|écrire|courir|ouvrir|offrir|souffrir|dormir|jouer|chercher)$/.test(w)) return 'verb'
  if (/(er|ir|re|oir)$/.test(w) && w.length > 4) return 'verb'
  // Common adjective endings
  if (/(eux|euse|ais|aise|ien|ienne|if|ive|al|ale|el|elle|ique|able|ible|ant|ante)$/.test(w)) return 'adjective'
  // Common noun endings  
  if (/(tion|sion|ment|eur|rice|iste|isme|age|ure|ance|ence|té|tié|oir|oire)$/.test(w)) return 'noun'
  // Common adverb endings
  if (/ment$/.test(w) && w.length > 6) return 'adverb'
  // Common pronouns
  if (['je','tu','il','elle','nous','vous','ils','elles','me','te','se','lui','leur','y','en','on','ce','cela','ça','qui','que','quoi','dont','où'].includes(w)) return 'pronoun'
  // Common prepositions
  if (['de','du','des','à','au','aux','en','dans','sur','sous','par','pour','avec','sans','entre','vers','chez','contre','depuis','pendant','avant','après','devant','derrière','selon','sauf'].includes(w)) return 'preposition'
  // Common conjunctions
  if (['et','ou','mais','donc','or','ni','car','que','quand','comme','si','lorsque','puisque','parce','bien','alors'].includes(w)) return 'conjunction'
  // Common articles/determiners
  if (['le','la','les','un','une','des','mon','ma','mes','ton','ta','tes','son','sa','ses','notre','nos','votre','vos','leur','leurs','ce','cet','cette','ces'].includes(w)) return 'determiner'
  return 'unknown'
}

export async function GET(req: NextRequest) {
  const word = req.nextUrl.searchParams.get('word')
  const mode = req.nextUrl.searchParams.get('mode') || 'translate'

  if (!word) return NextResponse.json({ error: 'No word provided' }, { status: 400 })

  // Autocomplete — French words only
  if (mode === 'suggest') {
    try {
      const lastWord = word.trim().split(/\s+/).pop() || ''
      const res = await fetch(`https://api.datamuse.com/words?sp=${encodeURIComponent(lastWord)}*&v=fr&max=8`)
      const words: { word: string }[] = await res.json()
      return NextResponse.json({ suggestions: words.map(w => w.word) })
    } catch {
      return NextResponse.json({ suggestions: [] })
    }
  }

  // Validate single word
  if (mode === 'validate') {
    try {
      const res = await fetch(`https://api.datamuse.com/words?sp=${encodeURIComponent(word)}&v=fr&max=10`)
      const words: { word: string }[] = await res.json()
      const valid = words.some(w => w.word.toLowerCase() === word.toLowerCase())
      return NextResponse.json({ valid })
    } catch {
      return NextResponse.json({ valid: false })
    }
  }

  // Full translation
  try {
    // 1. Full sentence translation
    const sentenceRes = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(word)}&langpair=fr|en`
    )
    const sentenceData = await sentenceRes.json()
    const translation = sentenceData.responseData?.translatedText || ''

    // 2. Per-word translation + POS
    const tokens = word.trim().split(/\s+/)
    const wordTranslations: Record<string, string> = {}
    const wordPos: Record<string, string> = {}

    await Promise.all(
      tokens.map(async (token) => {
        const clean = token.replace(/[^a-zA-ZÀ-ÿ'-]/g, '')
        if (!clean) return
        const key = clean.toLowerCase()

        // Guess POS from rules first (fast, reliable)
        const rulesPos = guessPosFromWord(clean)

        // Try Datamuse for POS tag (French lexicon)
        let pos = rulesPos
        try {
          const posRes = await fetch(
            `https://api.datamuse.com/words?sp=${encodeURIComponent(clean)}&v=fr&md=p&max=3`
          )
          const posData: { word: string; tags?: string[] }[] = await posRes.json()
          const match = posData.find(w => w.word.toLowerCase() === key)
          if (match?.tags) {
            const posMap: Record<string, string> = {
              n: 'noun', v: 'verb', adj: 'adjective', adv: 'adverb',
              u: 'unknown', p: 'pronoun', conj: 'conjunction', prep: 'preposition'
            }
            const tag = match.tags.find(t => posMap[t])
            if (tag) pos = posMap[tag]
          }
        } catch { /* keep rules-based pos */ }

        wordPos[key] = pos

        // Translate the word — try MyMemory
        try {
          const trRes = await fetch(
            `https://api.mymemory.translated.net/get?q=${encodeURIComponent(clean)}&langpair=fr|en`
          )
          const trData = await trRes.json()
          const tr = trData.responseData?.translatedText || ''
          // Only use if it's a real translation (different from input, not empty)
          if (tr && tr.toLowerCase() !== key && tr.toLowerCase() !== clean.toLowerCase()) {
            wordTranslations[key] = tr
          } else {
            // Fallback: try Datamuse means-like
            const dmRes = await fetch(
              `https://api.datamuse.com/words?ml=${encodeURIComponent(clean)}&v=fr&max=1`
            )
            const dmData: { word: string }[] = await dmRes.json()
            wordTranslations[key] = dmData[0]?.word || clean
          }
        } catch {
          wordTranslations[key] = clean
        }
      })
    )

    return NextResponse.json({ translation, wordTranslations, wordPos, original: word })
  } catch {
    return NextResponse.json({ error: 'Translation failed' }, { status: 500 })
  }
}
