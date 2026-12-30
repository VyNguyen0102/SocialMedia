-- For videos, width and height are the size on screen: rotated, with square pixels.
ALTER TABLE media ADD COLUMN video_codec TEXT;
ALTER TABLE media ADD COLUMN audio_codec TEXT;
ALTER TABLE media ADD COLUMN fps REAL;
ALTER TABLE media ADD COLUMN rotation INTEGER;
-- Relative to userData/media.
ALTER TABLE media ADD COLUMN poster_path TEXT;
