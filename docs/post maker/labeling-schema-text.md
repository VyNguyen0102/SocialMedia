---
type: tech-research
project: aci-ad-creative-intelligence
status: draft
date: 2026-12-30
tags: [labeling-schema, structured-output, text, threads, facebook]
---

# Labeling Schema — Short-Form Text & Carousel (Threads / Facebook)

Quy ước gắn nhãn (**Labeling Schema**) phục vụ **Structured Extraction**, **Hybrid RAG metadata filtering** và **Golden Dataset annotation** cho bài viết ngắn, chuỗi thread và carousel.

## 1. Shared Core Schema (Dùng chung với `labeling-schema-video.md`)
- **`objective`** `[single-label]`: `viral_reach` | `conversion` | `hybrid`
- **`content_pillar`** `[single-label]`: `educational` | `case_study` | `personal_opinion` | `behind_the_scenes` | `news_trend`
- **`funnel_stage`** `[single-label]`: `TOFU` | `MOFU` | `BOFU`
- **`content_angle`** `[single-label]`: `debate` | `empathy` | `step_by_step` | `mistake_warning` | `storytelling`
- **`psych_triggers`** `[primary: single | secondary: multi, max=2]`:
  `loss_aversion` | `social_proof` | `authority` | `scarcity_urgency` | `curiosity` | `contrast_anchoring` | `identity_belonging` | `reciprocity`
- **`narrative_framework`** `[single-label]`: `PAS` | `AIDA` | `BAB` | `FAB` | `Listicle` | `Review_Unbox`
- **`objection_type`** `[single-label]`:
  `price_too_high` | `trust_doubt` | `efficacy_doubt` | `not_suitable_for_me` | `convenience_friction` | `timing_delay` | `none`
- **`proof_type`** `[single-label]`:
  `screenshot_review` | `stats_data` | `before_after_photo` | `third_party_cert` | `personal_story` | `none`
- **`pitch_style`** `[single-label]`: `soft_native` | `demo_proof` | `comparison_anchor` | `offer_stack` | `objection_handle` | `no_pitch`
- **`cta_type`** `[single-label]`: `buy_now` | `comment_keyword` | `follow_save` | `click_bio` | `none`
- **`compliance_risk`** `[single-label]`: `safe` | `caution_soft_claim` | `high_risk_banned_claim`

## 2. Modality-Specific Features — Text
- **`platform`** `[single-label]`: `threads` | `facebook`
- **`hook_type`** `[single-label]` *(window: 1–2 dòng đầu trước truncation)*:
  `pain_callout` | `contrarian_claim` | `curiosity_gap` | `open_question` | `proof_first` | `story_relatable` | `hot_take`
- **`text_format`** `[single-label]`:
  `text_only` | `single_image_long_text` | `carousel_text` | `thread_chain` | `screenshot_proof`
- **`reading_structure`** `[single-label]`:
  `short_punchy_lines` | `numbered_list` | `story_arc` | `contrast_before_after` | `qa_dialogue` | `mini_essay`
- **`attachment_type`** `[single-label]`:
  `none` | `meme_relatable` | `chat_screenshot` | `result_photo` | `infographic_slide` | `product_photo`
- **`engagement_driver`** `[single-label]`: `debate` | `relatable_tag` | `save_utility` | `social_currency` | `curiosity_comment`
- **`voice_tone`** `[single-label]`: `casual_friend` | `expert_calm` | `sarcastic` | `urgent_news` | `vulnerable_confession`

## 3. Formatting Constraints (Deterministic Post-Generation Checks)
- **`length_bucket`** `[single-label]`: `micro` *(<50 words)* | `short` *(50–150 words)* | `medium` *(150–350 words)* | `long` *(>350 words)*
- **`threads`:** `< 20 words/sentence`, `< 3 lines/paragraph`, kết thúc bằng 1 câu hỏi mở tối ưu `replies`.
- **`facebook`:** Đủ context hoặc Carousel `5–7 slides`, tối ưu `dwell_time` và `saves`.

## 4. Target Metrics (Raw Ground-Truth Signals)
- **`threads`:** `views`, `likes`, `replies`, `reposts`
- **`facebook`:** `reach`, `likes`, `comments`, `shares`, `saves`

## 5. Annotation Rules (Disambiguation)
- **`open_question` vs. `curiosity_gap`:** Có câu hỏi trực diện hướng tới người đọc (`?`) → gán `open_question`; bỏ lửng thông tin dạng câu khẳng định → gán `curiosity_gap`.
- **`hot_take` vs. `contrarian_claim`:** `hot_take` là quan điểm chủ quan ngắn, sắc trên Threads; `contrarian_claim` là phản bác một lời khuyên/niềm tin phổ biến có lập luận.
- **Grounding bắt buộc:** Mọi nhãn `funnel_stage`, `psych_triggers` và `objection_type` phải đi kèm `evidence_quotes` trích nguyên văn từ nội dung bài viết.
