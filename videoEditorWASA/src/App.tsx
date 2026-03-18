import { AnimatePresence, motion } from 'framer-motion'
import { AudioLines, Download, LoaderCircle, Upload, WandSparkles } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom'
import './App.css'

type PipelineTranscriber = (input: unknown, options?: Record<string, unknown>) => Promise<unknown>
type LanguageMode = 'spanish' | 'auto'
type WordTimestamp = {
  start: number
  end: number
  word: string
}

type ModelOption = {
  id: string
  label: string
  description: string
}

const TARGET_SAMPLE_RATE = 16000
const MODEL_OPTIONS: ModelOption[] = [
  {
    id: 'Xenova/whisper-tiny',
    label: 'Whisper Tiny (rápido)',
    description: 'Más veloz, menor precisión.',
  },
  {
    id: 'Xenova/whisper-base',
    label: 'Whisper Base (equilibrado)',
    description: 'Recomendado para stream y uso general.',
  },
  {
    id: 'Xenova/whisper-small',
    label: 'Whisper Small (más preciso)',
    description: 'Mayor calidad, más pesado y más lento.',
  },
]

const mixToMono = (audioBuffer: AudioBuffer): Float32Array => {
  if (audioBuffer.numberOfChannels === 1) {
    return audioBuffer.getChannelData(0)
  }

  const mono = new Float32Array(audioBuffer.length)

  for (let channelIndex = 0; channelIndex < audioBuffer.numberOfChannels; channelIndex += 1) {
    const channelData = audioBuffer.getChannelData(channelIndex)
    for (let sampleIndex = 0; sampleIndex < channelData.length; sampleIndex += 1) {
      mono[sampleIndex] += channelData[sampleIndex] / audioBuffer.numberOfChannels
    }
  }

  return mono
}

const resampleAudio = (input: Float32Array, fromRate: number, toRate: number): Float32Array => {
  if (fromRate === toRate) {
    return input
  }

  const ratio = fromRate / toRate
  const outputLength = Math.max(1, Math.round(input.length / ratio))
  const output = new Float32Array(outputLength)

  for (let outputIndex = 0; outputIndex < outputLength; outputIndex += 1) {
    const sourceIndex = outputIndex * ratio
    const lower = Math.floor(sourceIndex)
    const upper = Math.min(lower + 1, input.length - 1)
    const weight = sourceIndex - lower
    output[outputIndex] = input[lower] * (1 - weight) + input[upper] * weight
  }

  return output
}

const decodeMp3ToMono16k = async (file: File): Promise<Float32Array> => {
  const audioContext = new AudioContext()

  try {
    const fileBuffer = await file.arrayBuffer()
    const decoded = await audioContext.decodeAudioData(fileBuffer)
    const mono = mixToMono(decoded)
    return resampleAudio(mono, decoded.sampleRate, TARGET_SAMPLE_RATE)
  } finally {
    await audioContext.close()
  }
}

const removeRepeatedWords = (input: string): string => {
  const words = input.split(/\s+/).filter(Boolean)
  if (words.length === 0) {
    return ''
  }

  const result: string[] = []
  let lastWord = ''
  let streak = 0

  for (const word of words) {
    const normalized = word.toLowerCase()
    if (normalized === lastWord) {
      streak += 1
      if (streak <= 2) {
        result.push(word)
      }
    } else {
      lastWord = normalized
      streak = 1
      result.push(word)
    }
  }

  return result.join(' ')
}

const removeRepeatedPhrases = (input: string): string => {
  const words = input.split(/\s+/).filter(Boolean)
  if (words.length < 8) {
    return input
  }

  const cleaned: string[] = []
  let index = 0

  while (index < words.length) {
    let skipped = false

    for (let phraseLength = 8; phraseLength >= 3; phraseLength -= 1) {
      if (index + phraseLength * 2 > words.length) {
        continue
      }

      const phrase = words.slice(index, index + phraseLength).join(' ').toLowerCase()
      const nextPhrase = words
        .slice(index + phraseLength, index + phraseLength * 2)
        .join(' ')
        .toLowerCase()

      if (phrase === nextPhrase) {
        cleaned.push(...words.slice(index, index + phraseLength))

        while (index + phraseLength <= words.length) {
          const candidate = words
            .slice(index, index + phraseLength)
            .join(' ')
            .toLowerCase()
          if (candidate !== phrase) {
            break
          }
          index += phraseLength
        }

        skipped = true
        break
      }
    }

    if (!skipped) {
      cleaned.push(words[index])
      index += 1
    }
  }

  return cleaned.join(' ')
}

const polishTranscript = (text: string): string => {
  const compactSpaces = text.replace(/\s+/g, ' ').trim()
  const withoutWordLoops = removeRepeatedWords(compactSpaces)
  const withoutPhraseLoops = removeRepeatedPhrases(withoutWordLoops)
  return withoutPhraseLoops.replace(/\s+([.,!?;:])/g, '$1').trim()
}

const getRepetitionScore = (text: string): number => {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length < 3) {
    return 0
  }

  let repeated = 0
  for (let index = 1; index < words.length; index += 1) {
    if (words[index] === words[index - 1]) {
      repeated += 1
    }
  }

  return repeated / words.length
}

const formatTimestamp = (seconds: number): string => {
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  const hours = Math.floor(safeSeconds / 3600)
  const minutes = Math.floor((safeSeconds % 3600) / 60)
  const wholeSeconds = Math.floor(safeSeconds % 60)
  const milliseconds = Math.round((safeSeconds - Math.floor(safeSeconds)) * 1000)

  return `${hours.toString().padStart(2, '0')}:${minutes
    .toString()
    .padStart(2, '0')}:${wholeSeconds.toString().padStart(2, '0')}.${milliseconds
    .toString()
    .padStart(3, '0')}`
}

const splitChunkIntoWordTimestamps = (text: string, start: number, end: number): WordTimestamp[] => {
  const words = text
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean)

  if (words.length === 0) {
    return []
  }

  const chunkDuration = Math.max(0.01, end - start)
  return words.map((word, index) => {
    const ratioStart = index / words.length
    const ratioEnd = (index + 1) / words.length
    return {
      word,
      start: start + chunkDuration * ratioStart,
      end: start + chunkDuration * ratioEnd,
    }
  })
}

const extractWordTimestamps = (result: unknown): WordTimestamp[] => {
  if (!(typeof result === 'object' && result !== null && 'chunks' in result)) {
    return []
  }

  const chunks = (result as { chunks?: unknown }).chunks
  if (!Array.isArray(chunks)) {
    return []
  }

  const words: WordTimestamp[] = []

  for (const chunk of chunks) {
    if (!(typeof chunk === 'object' && chunk !== null)) {
      continue
    }

    const chunkText =
      'text' in chunk && typeof (chunk as { text?: unknown }).text === 'string'
        ? ((chunk as { text: string }).text || '').trim()
        : ''

    if (!chunkText) {
      continue
    }

    const timestampRaw = 'timestamp' in chunk ? (chunk as { timestamp?: unknown }).timestamp : undefined

    if (Array.isArray(timestampRaw)) {
      const chunkStart = Number(timestampRaw[0])
      const chunkEnd = Number(timestampRaw[1])
      if (Number.isFinite(chunkStart) && Number.isFinite(chunkEnd) && chunkEnd >= chunkStart) {
        words.push(...splitChunkIntoWordTimestamps(chunkText, chunkStart, chunkEnd))
        continue
      }

      if (Number.isFinite(chunkStart)) {
        const chunkEstimatedEnd = chunkStart + Math.max(0.2, chunkText.split(/\s+/).length * 0.35)
        words.push(...splitChunkIntoWordTimestamps(chunkText, chunkStart, chunkEstimatedEnd))
      }
    }
  }

  return words
}

const estimateWordTimestamps = (text: string, totalDurationSeconds: number): WordTimestamp[] => {
  const words = text
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean)

  if (words.length === 0) {
    return []
  }

  const duration = Math.max(1, totalDurationSeconds)
  const secondsPerWord = duration / words.length

  return words.map((word, index) => {
    const start = index * secondsPerWord
    const end = (index + 1) * secondsPerWord
    return { word, start, end }
  })
}

function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand-block">
          <div className="brand-icon" aria-hidden="true">
            <WandSparkles size={18} />
          </div>
          <div>
            <p className="brand-title">VideoEditorWASA</p>
            <p className="brand-subtitle">AI Tools</p>
          </div>
        </div>

        <nav className="sidebar-nav" aria-label="Herramientas">
          <Link className="tool-link active" to="/dashboard/transcripcion">
            <AudioLines size={18} />
            <span>Transcripción</span>
          </Link>
        </nav>
      </aside>

      <section className="content-shell">
        <header className="navbar">
          <div>
            <h1 className="page-title">Dashboard</h1>
            <p className="page-subtitle">Herramientas de edición y automatización</p>
          </div>
          <span className="nav-badge">MVP</span>
        </header>

        <main className="workspace">{children}</main>
      </section>
    </div>
  )
}

function TranscriptionView() {
  const [audioFile, setAudioFile] = useState<File | null>(null)
  const [transcript, setTranscript] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [modelStatus, setModelStatus] = useState('Modelo no cargado')
  const [isTranscribing, setIsTranscribing] = useState(false)
  const [selectedModel, setSelectedModel] = useState('Xenova/whisper-base')
  const [languageMode, setLanguageMode] = useState<LanguageMode>('spanish')
  const [chunkLength, setChunkLength] = useState(25)
  const [strideLength, setStrideLength] = useState(5)
  const [repetitionPenalty, setRepetitionPenalty] = useState(1.15)
  const [noRepeatNgram, setNoRepeatNgram] = useState(3)
  const [temperature, setTemperature] = useState(0)
  const [wordTimestamps, setWordTimestamps] = useState<WordTimestamp[]>([])
  const [audioPreviewUrl, setAudioPreviewUrl] = useState('')
  const [currentPlaybackTime, setCurrentPlaybackTime] = useState(0)
  const transcribersRef = useRef<Map<string, PipelineTranscriber>>(new Map())

  const textName = useMemo(() => {
    const sourceName = audioFile?.name ?? 'transcripcion'
    return sourceName.replace(/\.[^.]+$/, '').trim() || 'transcripcion'
  }, [audioFile])

  const extractText = (result: unknown): string => {
    if (typeof result === 'string') {
      return result
    }

    if (typeof result === 'object' && result !== null && 'text' in result) {
      const textResult = (result as { text?: unknown }).text
      return typeof textResult === 'string' ? textResult : ''
    }

    return ''
  }

  const selectedModelInfo = useMemo(
    () => MODEL_OPTIONS.find((option) => option.id === selectedModel),
    [selectedModel]
  )

  const activeWordIndex = useMemo(
    () => wordTimestamps.findIndex((item) => currentPlaybackTime >= item.start && currentPlaybackTime < item.end),
    [currentPlaybackTime, wordTimestamps]
  )

  useEffect(() => {
    return () => {
      if (audioPreviewUrl) {
        URL.revokeObjectURL(audioPreviewUrl)
      }
    }
  }, [audioPreviewUrl])

  const loadModel = async (modelId: string): Promise<PipelineTranscriber> => {
    const cachedModel = transcribersRef.current.get(modelId)
    if (cachedModel) {
      return cachedModel
    }

    setModelStatus(`Cargando modelo: ${modelId}...`)
    const { pipeline, env } = await import('@xenova/transformers')

    env.allowLocalModels = false
    env.allowRemoteModels = true
    env.useBrowserCache = true

    const transcriber = await pipeline('automatic-speech-recognition', modelId)
    const typedTranscriber = transcriber as PipelineTranscriber
    transcribersRef.current.set(modelId, typedTranscriber)
    setModelStatus('Modelo listo')

    return typedTranscriber
  }

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = event.target.files?.[0] ?? null

    setAudioPreviewUrl((previousUrl) => {
      if (previousUrl) {
        URL.revokeObjectURL(previousUrl)
      }

      return selectedFile ? URL.createObjectURL(selectedFile) : ''
    })

    setAudioFile(selectedFile)
    setErrorMessage('')
    setTranscript('')
    setWordTimestamps([])
    setCurrentPlaybackTime(0)
  }

  const handleTranscribe = async () => {
    if (!audioFile) {
      setErrorMessage('Selecciona un archivo MP3 para transcribir.')
      return
    }

    setErrorMessage('')
    setIsTranscribing(true)

    try {
      const transcriber = await loadModel(selectedModel)
      setModelStatus('Procesando audio...')
      const mono16kAudio = await decodeMp3ToMono16k(audioFile)

      const safeChunkLength = Number.isFinite(chunkLength) ? Math.min(60, Math.max(10, chunkLength)) : 25
      const safeStrideLength = Number.isFinite(strideLength)
        ? Math.min(20, Math.max(2, Math.min(strideLength, safeChunkLength - 1)))
        : 5
      const safeNoRepeatNgram = Number.isFinite(noRepeatNgram)
        ? Math.min(8, Math.max(2, noRepeatNgram))
        : 3
      const safeRepetitionPenalty = Number.isFinite(repetitionPenalty)
        ? Math.min(2, Math.max(1, repetitionPenalty))
        : 1.15
      const safeTemperature = Number.isFinite(temperature)
        ? Math.min(1, Math.max(0, temperature))
        : 0

      setModelStatus('Transcribiendo audio...')
      const baseOptions = {
        chunk_length_s: safeChunkLength,
        stride_length_s: safeStrideLength,
        language: languageMode === 'spanish' ? 'spanish' : undefined,
        task: 'transcribe',
        return_timestamps: 'word' as const,
        generate_kwargs: {
          no_repeat_ngram_size: safeNoRepeatNgram,
          repetition_penalty: safeRepetitionPenalty,
          do_sample: false,
          temperature: safeTemperature,
        },
      }

      const result = await transcriber(mono16kAudio, baseOptions)

      let resultForTimestamps = result
      let parsedText = polishTranscript(extractText(result))

      if (parsedText && getRepetitionScore(parsedText) > 0.22) {
        setModelStatus('Ajustando transcripción por repetición detectada...')
        const retryResult = await transcriber(mono16kAudio, {
          ...baseOptions,
          chunk_length_s: Math.max(10, safeChunkLength - 5),
          stride_length_s: Math.max(2, safeStrideLength - 1),
          generate_kwargs: {
            no_repeat_ngram_size: Math.max(4, safeNoRepeatNgram + 1),
            repetition_penalty: Math.max(1.25, safeRepetitionPenalty + 0.1),
            do_sample: false,
            temperature: safeTemperature,
          },
        })
        resultForTimestamps = retryResult
        parsedText = polishTranscript(extractText(retryResult))
      }

      setTranscript(parsedText || 'No se pudo obtener texto de este audio.')
      const extractedWordTimestamps = extractWordTimestamps(resultForTimestamps)
      const finalWordTimestamps =
        extractedWordTimestamps.length > 0
          ? extractedWordTimestamps
          : estimateWordTimestamps(parsedText, mono16kAudio.length / TARGET_SAMPLE_RATE)
      setWordTimestamps(finalWordTimestamps)
      setModelStatus('Transcripción completada')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error desconocido'
      if (message.includes("Unexpected token '<'")) {
        setErrorMessage(
          'No se pudo descargar/cargar el modelo de transcripción. Verifica conexión a internet y recarga la página para que se vuelva a inicializar el modelo.'
        )
      } else {
        setErrorMessage(`No fue posible transcribir el audio (${message}).`)
      }
      setWordTimestamps([])
      setModelStatus('Error en transcripción')
    } finally {
      setIsTranscribing(false)
    }
  }

  const handleDownloadTxt = () => {
    if (!transcript.trim()) {
      setErrorMessage('No hay transcripción para descargar.')
      return
    }

    const blob = new Blob([transcript], { type: 'text/plain;charset=utf-8' })
    const txtUrl = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = txtUrl
    link.download = `${textName}.txt`
    link.click()
    URL.revokeObjectURL(txtUrl)
  }

  const handleDownloadTxtWithTimestamps = () => {
    if (!transcript.trim()) {
      setErrorMessage('No hay transcripción para descargar.')
      return
    }

    const timestampLines =
      wordTimestamps.length > 0
        ? wordTimestamps
            .map(
              (item) =>
                `(${formatTimestamp(item.start)}) (${item.word}) (${formatTimestamp(item.end)})`
            )
            .join('\n')
        : 'No hay timestamps disponibles.'

    const content = [
      'TRANSCRIPCION',
      transcript,
      '',
      'TIMESTAMPS POR PALABRA',
      timestampLines,
    ].join('\n')

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
    const txtUrl = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = txtUrl
    link.download = `${textName}-timestamps.txt`
    link.click()
    URL.revokeObjectURL(txtUrl)
  }

  return (
    <motion.section
      className="transcription-card"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24 }}
    >
      <div className="card-headline">
        <AudioLines size={24} />
        <div>
          <h2>Transcripción de MP3</h2>
          <p>Sube tu archivo, genera texto editable y descarga en formato TXT.</p>
        </div>
      </div>

      <section className="params-panel" aria-label="Parámetros de transcripción">
        <div className="params-header">
          <h3>Parámetros de transcripción</h3>
          <p>Ajusta modelo y calidad según velocidad y precisión que necesites.</p>
        </div>

        <div className="params-grid">
          <label className="param-field" htmlFor="model-select">
            <span>Modelo</span>
            <select
              id="model-select"
              value={selectedModel}
              onChange={(event) => setSelectedModel(event.target.value)}
              disabled={isTranscribing}
            >
              {MODEL_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
            <small>{selectedModelInfo?.description}</small>
          </label>

          <label className="param-field" htmlFor="language-mode">
            <span>Idioma</span>
            <select
              id="language-mode"
              value={languageMode}
              onChange={(event) => setLanguageMode(event.target.value as LanguageMode)}
              disabled={isTranscribing}
            >
              <option value="spanish">Español forzado</option>
              <option value="auto">Auto-detección</option>
            </select>
          </label>

          <label className="param-field" htmlFor="chunk-length">
            <span>Chunk (segundos)</span>
            <input
              id="chunk-length"
              type="number"
              min={10}
              max={60}
              step={1}
              value={chunkLength}
              onChange={(event) => setChunkLength(Number(event.target.value))}
              disabled={isTranscribing}
            />
          </label>

          <label className="param-field" htmlFor="stride-length">
            <span>Stride (segundos)</span>
            <input
              id="stride-length"
              type="number"
              min={2}
              max={20}
              step={1}
              value={strideLength}
              onChange={(event) => setStrideLength(Number(event.target.value))}
              disabled={isTranscribing}
            />
          </label>

          <label className="param-field" htmlFor="no-repeat-ngram">
            <span>No repeat n-gram</span>
            <input
              id="no-repeat-ngram"
              type="number"
              min={2}
              max={8}
              step={1}
              value={noRepeatNgram}
              onChange={(event) => setNoRepeatNgram(Number(event.target.value))}
              disabled={isTranscribing}
            />
          </label>

          <label className="param-field" htmlFor="repetition-penalty">
            <span>Repetition penalty</span>
            <input
              id="repetition-penalty"
              type="number"
              min={1}
              max={2}
              step={0.05}
              value={repetitionPenalty}
              onChange={(event) => setRepetitionPenalty(Number(event.target.value))}
              disabled={isTranscribing}
            />
          </label>

          <label className="param-field" htmlFor="temperature">
            <span>Temperature</span>
            <input
              id="temperature"
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={temperature}
              onChange={(event) => setTemperature(Number(event.target.value))}
              disabled={isTranscribing}
            />
          </label>
        </div>
      </section>

      <div className="file-row">
        <label className="upload-box" htmlFor="audio-upload">
          <Upload size={18} />
          <span>{audioFile ? audioFile.name : 'Seleccionar archivo MP3'}</span>
        </label>
        <input
          id="audio-upload"
          type="file"
          accept="audio/mpeg,.mp3"
          onChange={handleFileChange}
          aria-label="Subir audio MP3"
        />
      </div>

      {audioPreviewUrl ? (
        <section className="audio-player-panel" aria-label="Reproductor de audio">
          <h3>Reproductor</h3>
          <audio
            controls
            src={audioPreviewUrl}
            className="audio-player"
            onTimeUpdate={(event) => setCurrentPlaybackTime(event.currentTarget.currentTime)}
            onSeeked={(event) => setCurrentPlaybackTime(event.currentTarget.currentTime)}
            onLoadedMetadata={() => setCurrentPlaybackTime(0)}
          />
        </section>
      ) : null}

      <div className="action-row">
        <button type="button" className="btn-primary" onClick={handleTranscribe} disabled={isTranscribing}>
          {isTranscribing ? <LoaderCircle className="spin" size={18} /> : <WandSparkles size={18} />}
          <span>{isTranscribing ? 'Transcribiendo...' : 'Generar transcripción'}</span>
        </button>

        <button type="button" className="btn-secondary" onClick={handleDownloadTxt} disabled={!transcript.trim()}>
          <Download size={18} />
          <span>Descargar TXT</span>
        </button>

        <button
          type="button"
          className="btn-secondary"
          onClick={handleDownloadTxtWithTimestamps}
          disabled={!transcript.trim()}
        >
          <Download size={18} />
          <span>Descargar TXT + timestamps</span>
        </button>
      </div>

      <p className="status-line">{modelStatus}</p>

      <AnimatePresence>
        {errorMessage ? (
          <motion.p
            className="error-line"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2 }}
          >
            {errorMessage}
          </motion.p>
        ) : null}
      </AnimatePresence>

      <section className="transcript-viewer-panel" aria-label="Texto transcrito">
        <h3 className="editor-label">Texto transcrito (no editable)</h3>
        <div className="transcript-viewer">
          {wordTimestamps.length > 0 ? (
            wordTimestamps.map((item, index) => (
              <span
                key={`${item.word}-${item.start}-${index}`}
                className={`transcript-word ${index === activeWordIndex ? 'active' : ''}`}
              >
                {item.word}{' '}
              </span>
            ))
          ) : (
            <span>{transcript || 'La transcripción aparecerá aquí...'}</span>
          )}
        </div>
      </section>

      <section className="timestamps-panel" aria-label="Palabras con timestamp">
        <h3>Palabras con timestamp</h3>
        {wordTimestamps.length > 0 ? (
          <div className="timestamps-list">
            {wordTimestamps.map((item, index) => (
              <p className="timestamp-row" key={`${item.word}-${item.start}-${index}`}>
                ({formatTimestamp(item.start)}) ({item.word}) ({formatTimestamp(item.end)})
              </p>
            ))}
          </div>
        ) : (
          <p className="timestamps-empty">Aquí aparecerá cada palabra con su hora de inicio y fin.</p>
        )}
      </section>
    </motion.section>
  )
}

function DashboardPage() {
  return (
    <DashboardLayout>
      <TranscriptionView />
    </DashboardLayout>
  )
}

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/dashboard/transcripcion" element={<DashboardPage />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
