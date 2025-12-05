import { useState, useRef } from 'react';
import { X, Film, Loader, Check, AlertCircle, Upload } from 'lucide-react';
import { supabase } from '../lib/supabase';

interface VideoUploadWithMuxForMasterclassProps {
  userId: string;
  onVideoSelected: (playbackId: string, videoUploadId: string) => void;
}

export default function VideoUploadWithMuxForMasterclass({
  userId,
  onVideoSelected
}: VideoUploadWithMuxForMasterclassProps) {
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [playbackId, setPlaybackId] = useState<string | null>(null);
  const [videoUploadId, setVideoUploadId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const ALLOWED_VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'];

  const isValidVideoFile = (file: File): boolean => {
    return ALLOWED_VIDEO_TYPES.includes(file.type) && file.size <= 500 * 1024 * 1024;
  };

  const handleFileSelect = (file: File | null) => {
    if (!file) return;

    if (!isValidVideoFile(file)) {
      if (!ALLOWED_VIDEO_TYPES.includes(file.type)) {
        setError('Video type not supported. Please upload MP4, WebM, or MOV.');
      } else {
        setError('Video must be smaller than 500MB');
      }
      return;
    }

    setVideoFile(file);
    setError(null);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFileSelect(file);
  };

  const handleDrag = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);

    const file = e.dataTransfer.files?.[0];
    if (file) handleFileSelect(file);
  };

  const handleUpload = async () => {
    if (!videoFile) {
      setError('Please select a video file');
      return;
    }

    setIsUploading(true);
    setError(null);

    try {
      // Step 1: Upload to B2 via Edge Function (server-side, no CORS issues)
      const filename = `masterclass_videos/${userId}/${Date.now()}-${videoFile.name}`;
      const uploadFormData = new FormData();
      uploadFormData.append('file', videoFile);
      uploadFormData.append('filename', filename);
      uploadFormData.append('contentType', videoFile.type);

      const uploadResponse = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/upload-to-b2`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
          },
          body: uploadFormData,
        }
      );

      if (!uploadResponse.ok) {
        throw new Error('Failed to upload video to storage');
      }

      // Step 2: Process video with Mux
      setIsUploading(false);
      setIsProcessing(true);

      const processResponse = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/process-masterclass-video`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
          },
          body: JSON.stringify({
            filename: filename,
            userId: userId,
          }),
        }
      );

      if (!processResponse.ok) {
        throw new Error('Failed to process video with Mux');
      }

      const muxData = await processResponse.json();

      if (!muxData.data?.id) {
        throw new Error('Failed to create Mux asset');
      }

      // Step 3: Poll for Mux asset ready status
      await pollForPlaybackId(muxData.data.id);

      setIsProcessing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
      setIsUploading(false);
      setIsProcessing(false);
    }
  };

  const pollForPlaybackId = async (assetId: string, attempts = 0) => {
    if (attempts > 120) { // 2 minutes max
      throw new Error('Mux asset took too long to process');
    }

    const { data, error } = await supabase
      .from('masterclass_video_uploads')
      .select('id, playback_id, status')
      .eq('asset_id', assetId)
      .single();

    if (error || !data) {
      throw new Error('Could not fetch video upload status');
    }

    if (data.playback_id && data.status === 'ready') {
      setPlaybackId(data.playback_id);
      setVideoUploadId(data.id);
      onVideoSelected(data.playback_id, data.id);
      return;
    }

    // Poll again in 1 second
    await new Promise(resolve => setTimeout(resolve, 1000));
    await pollForPlaybackId(assetId, attempts + 1);
  };

  const handleReset = () => {
    setVideoFile(null);
    setPlaybackId(null);
    setVideoUploadId(null);
    setError(null);
    setIsUploading(false);
    setIsProcessing(false);
    setUploadProgress(0);
  };

  if (playbackId && videoUploadId) {
    return (
      <div className="p-4 bg-green-50 border border-green-200 rounded-lg">
        <div className="flex items-center gap-3">
          <Check className="w-5 h-5 text-green-600" />
          <div className="flex-1">
            <p className="font-medium text-green-900">Video Ready for Upload</p>
            <p className="text-sm text-green-700 mt-1">
              This video will be included when you save the course
            </p>
          </div>
          <button
            onClick={handleReset}
            className="p-2 hover:bg-green-100 rounded transition-colors"
          >
            <X className="w-4 h-4 text-green-600" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        onChange={handleInputChange}
        accept="video/*"
        className="hidden"
        disabled={isUploading || isProcessing}
      />

      <div
        onDragEnter={handleDrag}
        onDragLeave={handleDrag}
        onDragOver={handleDrag}
        onDrop={handleDrop}
        className={`w-full px-4 py-8 border-2 border-dashed rounded-lg transition flex flex-col items-center justify-center gap-2 ${
          isUploading || isProcessing ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
        } ${
          dragActive
            ? 'border-purple-500 bg-purple-50'
            : 'border-slate-300 hover:border-purple-500 hover:bg-purple-50'
        }`}
        onClick={() => !isUploading && !isProcessing && fileInputRef.current?.click()}
      >
        {isUploading || isProcessing ? (
          <>
            <Loader className="w-6 h-6 text-purple-600 animate-spin" />
            <span className="font-medium text-slate-600">
              {isUploading ? `Uploading... ${uploadProgress}%` : 'Processing with Mux...'}
            </span>
          </>
        ) : (
          <>
            <Film className="w-6 h-6 text-slate-600" />
            <span className="font-medium text-slate-600">
              {dragActive ? 'Drop your video here' : 'Click to upload or drag video'}
            </span>
            <span className="text-sm text-slate-500">MP4, WebM, MOV (max 500MB)</span>
          </>
        )}
      </div>

      {videoFile && !isProcessing && (
        <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 flex items-center gap-3">
          <Film className="w-5 h-5 text-purple-500 flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-slate-700 truncate">{videoFile.name}</p>
            <p className="text-xs text-slate-500">{(videoFile.size / 1024 / 1024).toFixed(2)} MB</p>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
          <p className="text-sm text-red-700">{error}</p>
        </div>
      )}

      {videoFile && !isProcessing && (
        <button
          onClick={handleUpload}
          disabled={isUploading}
          className="w-full px-4 py-2 bg-purple-600 hover:bg-purple-700 disabled:bg-purple-400 text-white rounded-lg font-medium transition flex items-center justify-center gap-2"
        >
          <Upload className="w-4 h-4" />
          Upload Video
        </button>
      )}
    </div>
  );
}
