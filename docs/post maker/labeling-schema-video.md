---
type: tech-research
project: aci-ad-creative-intelligence
status: draft
date: 2026-12-30
tags: [labeling-schema, structured-output, video, multimodal, classification]
---

# Labeling Schema — Short-Form Video (TikTok / Reels)

Quy ước gắn nhãn (**Labeling Schema**) phục vụ **Structured Extraction**, **Hybrid RAG metadata filtering** và **Golden Dataset annotation** cho nội dung video ngắn.

## 1. Shared Core Schema (Dùng chung với `labeling-schema-text.md`)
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
  `live_demo` | `before_after` | `screenshot_review` | `stats_data` | `third_party_cert` | `personal_story` | `none`
- **`pitch_style`** `[single-label]`: `soft_native` | `demo_proof` | `comparison_anchor` | `offer_stack` | `objection_handle` | `no_pitch`
- **`cta_type`** `[single-label]`: `buy_now` | `comment_keyword` | `follow_save` | `click_bio` | `none`
- **`compliance_risk`** `[single-label]`: `safe` | `caution_soft_claim` | `high_risk_banned_claim`

## 2. Modality-Specific Features — Video
- **`hook_type`** `[single-label]` *(window: 0–3s)*:
  `pain_callout` | `contrarian_claim` | `curiosity_gap` | `open_question` | `proof_first` | `story_relatable` | `visual_shock`
- **`video_format`** `[single-label]`: `talking_head` | `ugc_pov` | `skit_drama` | `voiceover_broll` | `screen_record`
- **`retention_devices`** `[multi-label]`: `open_loop` | `pattern_interrupt` | `countdown_list` | `before_after_reveal` | `seamless_loop`
- **`engagement_driver`** `[single-label]`: `debate` | `relatable_tag` | `save_utility` | `social_currency` | `curiosity_comment`
- **`voice_tone`** `[single-label]`: `casual_friend` | `expert_calm` | `sarcastic` | `urgent_news` | `vulnerable_confession`
- **`audio_modality`** `[single-label]`: `talking_voice` | `voiceover` | `trending_music_text` | `asmr_sfx`
- **`production_style`** `[single-label]`: `lofi_ugc` | `studio_polished` | `faceless_stock`

## 3. Modular Production Attributes (Batch Generation)
- **`duration_bucket`** `[single-label]`: `under_15s` | `15_30s` | `30_60s` | `60_plus`
- **`pacing_tempo`** `[single-label]`: `fast_cut` *(1–2s/shot)* | `medium` *(3–4s/shot)* | `slow_calm`
- **`talent_requirement`** `[single-label]`: `creator_face` | `hands_only` | `faceless_ai_voice`
- **`shot_complexity`** `[single-label]`: `single_take` | `multi_scene_broll` | `screen_record`
- **`broll_slots`** `[multi-label]`: `problem_scene` | `unbox` | `texture_closeup` | `usage_demo` | `result_scene` | `screen_proof`
- **`assembly_slots`**: `[hook_slot]` + `[body_module]` + `[proof_slot]` + `[cta_variant]`

## 4. Target Metrics (Raw Ground-Truth Signals)
- `views`, `likes`, `comments`, `shares`, `saves`, `completion_rate` *(optional)*

## 5. Annotation Rules (Disambiguation)
- **`open_question` vs. `curiosity_gap`:** Có câu hỏi trực diện hướng tới người xem (`?`) → gán `open_question`; bỏ lửng thông tin dạng câu khẳng định → gán `curiosity_gap`.
- **`content_angle` vs. `engagement_driver`:** `content_angle` mô tả *cách triển khai nội dung*; `engagement_driver` mô tả *hành vi tương tác kỳ vọng*.
- **Grounding bắt buộc:** Mọi nhãn `funnel_stage`, `psych_triggers` và `objection_type` phải đi kèm `evidence_quotes` trích nguyên văn từ transcript / OCR overlay.
