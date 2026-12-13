import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Image as ImageIcon, RefreshCw, Trash2, Upload, X } from "lucide-react";
const ProductPhotoField = ({
  previewUrl,
  onChange,
  disabled = false
}) => {
  const fileInputRef = useRef(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [facingMode, setFacingMode] = useState("environment");
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState(null);
  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);
  useEffect(() => {
    return () => {
      stopCameraStream();
    };
  }, [stopCameraStream]);
  const startCamera = useCallback(
    async (mode) => {
      setCameraError(null);
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError("Live camera is not supported on this browser. Use Upload Photo instead.");
        return;
      }
      stopCameraStream();
      setCameraStarting(true);
      setCameraOpen(true);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: mode }, width: { ideal: 1280 }, height: { ideal: 960 } },
          audio: false
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {
          });
        }
      } catch {
        stopCameraStream();
        setCameraOpen(false);
        setCameraError(
          "Camera access was blocked or unavailable. Allow camera permission or choose Upload Photo."
        );
      } finally {
        setCameraStarting(false);
      }
    },
    [stopCameraStream]
  );
  useEffect(() => {
    if (cameraOpen && streamRef.current && videoRef.current && !videoRef.current.srcObject) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(() => {
      });
    }
  }, [cameraOpen]);
  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setCameraError("Camera is still warming up. Wait a second and tap Capture.");
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setCameraError("Could not capture photo frame.");
          return;
        }
        const nextUrl = URL.createObjectURL(blob);
        onChange(blob, nextUrl);
        stopCameraStream();
        setCameraOpen(false);
      },
      "image/jpeg",
      0.88
    );
  };
  const handleFilePicked = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setCameraError("Please select a JPG, PNG, or WebP image file.");
      return;
    }
    setCameraError(null);
    const nextUrl = URL.createObjectURL(file);
    onChange(file, nextUrl);
  };
  const handleFlipCamera = () => {
    const nextMode = facingMode === "environment" ? "user" : "environment";
    setFacingMode(nextMode);
    startCamera(nextMode);
  };
  const handleCloseCamera = () => {
    stopCameraStream();
    setCameraOpen(false);
  };
  return <div className="space-y-2">
      <input
    ref={fileInputRef}
    type="file"
    accept="image/jpeg,image/png,image/webp,image/*"
    onChange={handleFilePicked}
    className="hidden"
  />

      {cameraOpen ? <div className="rounded-lg border border-neutral-300 bg-neutral-950 p-2.5 space-y-2.5">
          <div className="relative rounded-md overflow-hidden bg-neutral-900 h-44 flex items-center justify-center">
            <video
    ref={videoRef}
    autoPlay
    playsInline
    muted
    className="w-full h-full object-cover"
  />
            {cameraStarting && <span className="absolute text-xs text-white/80 bg-black/50 px-3 py-1 rounded-md">
                Starting camera...
              </span>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
    type="button"
    onClick={handleFlipCamera}
    disabled={cameraStarting}
    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-neutral-200 bg-neutral-800 rounded-md hover:bg-neutral-700"
  >
              <RefreshCw className="w-3.5 h-3.5" />
              Flip
            </button>
            <div className="flex items-center gap-2">
              <button
    type="button"
    onClick={handleCloseCamera}
    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-neutral-300 bg-neutral-800 rounded-md hover:bg-neutral-700"
  >
                <X className="w-3.5 h-3.5" />
                Cancel
              </button>
              <button
    type="button"
    onClick={handleCapturePhoto}
    disabled={cameraStarting}
    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium text-white bg-[#0F766E] rounded-md hover:bg-[#0D625B] disabled:opacity-50"
  >
                <Camera className="w-3.5 h-3.5" />
                Capture Photo
              </button>
            </div>
          </div>
        </div> : previewUrl ? <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
    src={previewUrl}
    alt="Selected product preview"
    className="w-16 h-16 rounded-lg object-cover border border-neutral-200 bg-white shrink-0"
  />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#111315]">Product Photo Ready</p>
              <p className="text-[11px] text-neutral-500">
                Will appear in POS counter &amp; catalog
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
    type="button"
    disabled={disabled}
    onClick={() => startCamera(facingMode)}
    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-neutral-700 bg-white border border-neutral-200 rounded-md hover:bg-neutral-100"
  >
              <Camera className="w-3 h-3" />
              Retake
            </button>
            <button
    type="button"
    disabled={disabled}
    onClick={() => fileInputRef.current?.click()}
    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-neutral-700 bg-white border border-neutral-200 rounded-md hover:bg-neutral-100"
  >
              <Upload className="w-3 h-3" />
              Replace
            </button>
            <button
    type="button"
    disabled={disabled}
    onClick={() => onChange(null, null)}
    aria-label="Remove product photo"
    className="p-1.5 text-neutral-500 hover:text-red-700 bg-white border border-neutral-200 rounded-md hover:bg-red-50"
  >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div> : <div className="rounded-lg border border-dashed border-neutral-300 bg-neutral-50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-14 h-14 rounded-lg border border-neutral-200 bg-white flex items-center justify-center text-neutral-400 shrink-0">
              <ImageIcon className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#111315]">
                Product Photo <span className="font-normal text-neutral-500">(Optional)</span>
              </p>
              <p className="text-[11px] text-neutral-500">
                Take a live photo or upload an image for this SKU.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
    type="button"
    disabled={disabled}
    onClick={() => startCamera(facingMode)}
    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0F766E] rounded-md hover:bg-[#0D625B] disabled:opacity-50"
  >
              <Camera className="w-3.5 h-3.5" />
              Take Photo
            </button>
            <button
    type="button"
    disabled={disabled}
    onClick={() => fileInputRef.current?.click()}
    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#111315] bg-white border border-neutral-300 rounded-md hover:bg-neutral-100 disabled:opacity-50"
  >
              <Upload className="w-3.5 h-3.5" />
              Upload Photo
            </button>
          </div>
        </div>}

      {cameraError && <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
          {cameraError}
        </p>}
    </div>;
};
export {
  ProductPhotoField
};
