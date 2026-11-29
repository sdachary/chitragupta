'use client'

import { useRef, useState, useCallback, useEffect } from 'react'
import { Camera, CameraOff, Loader2 } from 'lucide-react'

interface BarcodeScannerProps {
  onScan: (code: string) => void
  disabled?: boolean
}

export function BarcodeScanner({ onScan, disabled }: BarcodeScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const detectorRef = useRef<BarcodeDetector | null>(null)
  const scanLoopRef = useRef<(() => void) | null>(null)
  const [active, setActive] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const stop = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop())
      streamRef.current = null
    }
    setActive(false)
  }, [])

  const scanLoop = useCallback(() => {
    if (!detectorRef.current || !active || !videoRef.current) return
    detectorRef.current.detect(videoRef.current).then(barcodes => {
      if (barcodes.length > 0) {
        onScan(barcodes[0].rawValue)
        stop()
        return
      }
      if (active && scanLoopRef.current) requestAnimationFrame(scanLoopRef.current)
    }).catch(() => {
      if (active && scanLoopRef.current) setTimeout(scanLoopRef.current, 500)
    })
  }, [active, onScan, stop])

  useEffect(() => {
    scanLoopRef.current = scanLoop
  }, [scanLoop])

  const start = useCallback(async () => {
    setError(null)
    detectorRef.current = 'BarcodeDetector' in window
      ? new BarcodeDetector({ formats: ['qr_code', 'ean_13', 'ean_8', 'code_128', 'upc_a', 'upc_e', 'code_39', 'code_93', 'itf', 'codabar', 'data_matrix', 'aztec', 'pdf417'] })
      : null

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play()
      }
      setActive(true)
      scanLoop()
    } catch {
      setError('Camera access denied or unavailable')
    }
  }, [scanLoop])

  if (disabled) return null

  return (
    <div className="space-y-2">
      {!active ? (
        <button
          type="button"
          onClick={start}
          className="h-9 px-3 rounded-lg border border-border bg-muted/20 hover:bg-muted/40 text-xs font-bold flex items-center gap-2 transition-colors"
        >
          <Camera className="h-3.5 w-3.5" />
          Scan Barcode
        </button>
      ) : (
        <div className="relative rounded-lg overflow-hidden bg-black">
          <video ref={videoRef} className="w-full h-48 object-cover" playsInline muted />
          <button
            type="button"
            onClick={stop}
            className="absolute top-2 right-2 h-8 w-8 rounded-full bg-black/60 flex items-center justify-center hover:bg-black/80 transition-colors"
          >
            <CameraOff className="h-4 w-4 text-white" />
          </button>
          <div className="absolute bottom-2 left-2 right-2 flex items-center gap-2">
            <Loader2 className="h-3 w-3 animate-spin text-white/60" />
            <span className="text-[10px] font-bold text-white/60 uppercase tracking-wider">Point camera at barcode</span>
          </div>
        </div>
      )}
      {error && <p className="text-[10px] font-bold text-destructive">{error}</p>}
    </div>
  )
}
