---
type: tech-research
project: aci-ad-creative-intelligence
status: active
date: 2026-12-30
tags: [onboarding, dev-guide, architecture, labeling-schema, end-to-end]
---

# Dev Onboarding Guide — Ad Creative Intelligence (`ACI`)

Tài liệu giúp lập trình viên mới hiểu nhanh **bối cảnh, domain, data contract và luồng xử lý End-to-End** của dự án `ACI`, tổng hợp từ [[system-workflow-architecture]], [[labeling-schema-video]] và [[labeling-schema-text]].

## 1. Bức tranh lớn (Đọc 30 giây là hiểu)

**`ACI` (Ad Creative Intelligence)** không phải web bán hàng, cũng không phải tool crawl & spam bài hàng loạt.

Nó là một **hệ thống phân tích & sinh kịch bản nội dung ngắn (TikTok, Reels, Threads, Facebook)** cho e-commerce / marketer:
1. **Đầu vào:** Video ngắn (`MP4`), bài viết (`text`), hoặc file `CSV` kèm số liệu tương tác.
2. **Việc hệ thống làm:** Mổ xẻ xem nội dung đó đang nói với ai, mở đầu kiểu gì, đánh vào tâm lý nào → **dùng toán học (không dùng AI)** để lọc ra bài thắng thật (`winner`) → rút thành **công thức khung xương (`skeleton_template`)**.
3. **Đầu ra:** Khi người dùng nhập mô tả sản phẩm của riêng họ, AI tìm lại các công thức thắng phù hợp nhất (**Hybrid RAG**), ghép thành **kịch bản mới** đúng chuẩn từng nền tảng và tự kiểm duyệt lỗi (**Critic Gate**).

## 2. Từ điển Domain cho Dev (Marketing → Kỹ thuật)

| Thuật ngữ trong Schema | Nghĩa đời thường | Tại sao Dev phải quan tâm? |
|---|---|---|
| **`objective`** | Mục tiêu bài: kéo người xem (`viral_reach`), bán hàng (`conversion`), hoặc cả hai (`hybrid`). | Hai mục tiêu này chấm điểm khác nhau — không được trộn khi query thống kê. |
| **`funnel_stage`** | **Trạng thái nhận thức** của khách (giống state machine): `TOFU` *(chưa biết mình cần mua)* → `MOFU` *(đang so sánh)* → `BOFU` *(sẵn sàng chốt đơn)*. | Quyết định AI được phép dùng lời văn/đòn bẩy nào (vd: `TOFU` không được ép *“mua ngay kẻo hết”*). |
| **`content_pillar`** | Chủ đề cột trụ của kênh (`educational`, `case_study`, `personal_opinion`, `behind_the_scenes`, `news_trend`). | Dùng để thống kê cặp tổ hợp thắng và giữ nội dung kênh cân bằng. |
| **`hook_type`** | Kiểu câu mở đầu ở **0–3s đầu** (video) hoặc **1–2 dòng đầu** (text) để chặn người dùng lướt qua. | Ảnh hưởng mạnh nhất đến tỷ lệ dừng lại xem (`3s Hold Rate`). |
| **`content_angle`** | **Góc nhìn biên tập** (tranh luận, đồng cảm, cảnh báo sai lầm, hướng dẫn từng bước, kể chuyện). | Khác với `engagement_driver` (hành vi tương tác ta *muốn* nhận lại). |
| **`psych_triggers`** | **Đòn bẩy tâm lý** khiến người xem tin/hành động (`loss_aversion`, `social_proof`, `authority`, ...). | `primary` là 1 nhãn chính, `secondary` tối đa 2 nhãn phụ (`multi-label max=2`). |
| **`narrative_framework`** | **Dàn ý kể chuyện** (`PAS`, `AIDA`, `BAB`, `FAB`, `Listicle`, `Review_Unbox`). | Giúp Script Agent sắp xếp thứ tự các đoạn logic thay vì viết lan man. |
| **`objection_type`** | **Rào cản mua hàng** mà bài đang gỡ (`price_too_high`, `trust_doubt`, `efficacy_doubt`, ...). | Ở `MOFU/BOFU`, người ta tạo nhiều biến thể bằng cách mỗi bài bẻ 1 rào cản. |
| **`proof_type`** | **Loại bằng chứng** hiển thị (`live_demo`, `before_after`, `screenshot_review`, `stats_data`, ...). | Để khâu sản xuất biết phải quay / chèn bằng chứng gì. |
| **`pitch_style` & `cta_type`** | Cách lồng ghép sản phẩm (mềm/demo/so sánh/combo...) và lời kêu gọi hành động cuối bài. | Đảm bảo chuyển mạch từ nội dung sang bán hàng không bị gượng. |
| **`compliance_risk`** | Mức rủi ro chính sách nền tảng (`safe`, `caution_soft_claim`, `high_risk_banned_claim`). | Tránh AI sinh câu cam kết quá đà gây bóp reach hoặc khóa tài khoản ads. |
| **`skeleton_template`** | **Khung xương trừu tượng** đã xóa thông tin riêng của bài gốc (vd: `[Nêu sai lầm] + [Giải thích ngắn] + [Bằng chứng cá nhân] + [CTA mềm]`). | Chính là template tái sử dụng để nhân chéo với chủ đề sản phẩm mới. |
| **`Winner vs. Loser`** | Lưu **cả bài thắng lẫn bài thua** trên cùng 1 kênh. | Chống **thiên lệch sống sót (Survivorship Bias)** — tránh tưởng mọi đặc điểm của bài viral đều là nguyên nhân thắng. |

## 3. Vì sao tách làm 2 file Schema (`video` và `text`)?

Cấu trúc của [[labeling-schema-video]] và [[labeling-schema-text]] dùng mô hình **1 Lõi Chung + 2 Nhánh Riêng**:

1. **Section 1 — `Shared Core Schema` (giống nhau 100%):** Cho phép chạy SQL/Analytics **xuyên nền tảng** (vd: *"rào cản `trust_doubt` đang thắng cả ở TikTok lẫn Threads?"*).
2. **Nhánh Video ([[labeling-schema-video]]):** Có thêm yếu tố nghe–nhìn (`video_format`, `retention_devices`, `audio_modality`, `production_style`) và nhóm **`Modular Production Attributes`** (`duration_bucket`, `pacing_tempo`, `talent_requirement`, `shot_complexity`, `broll_slots`, `assembly_slots`) để lắp ghép quay/dựng video hàng loạt `[hook_slot] + [body_module] + [proof_slot] + [cta_variant]`.
3. **Nhánh Text ([[labeling-schema-text]]):** Bỏ hết trường quay dựng vô nghĩa (giảm token, tránh LLM bị nhiễu); thay bằng đặc thù chữ (`text_format`, `reading_structure`, `attachment_type`, `length_bucket`) và **ràng buộc format cứng** cho Threads (`<20 từ/câu`, `<3 dòng/đoạn`) / Facebook (`Carousel 5–7 slide`).
4. **Quy tắc chống nhiễu bắt buộc (Annotation Rules):**
   - **Cardinality rõ ràng:** `[single-label]` → ánh xạ sang `Enum`/`Literal` trong Pydantic; `[multi-label, max=2]` → `list[Enum]` có validator giới hạn độ dài.
   - **Grounding bắt buộc (`evidence_quotes`):** Các nhãn nhạy cảm (`funnel_stage`, `psych_triggers`, `objection_type`) bắt buộc trích câu gốc nguyên văn từ bài/transcript để chống AI bịa và phục vụ highlight trên UI.
   - **Disambiguation:** Phân định ranh giới các cặp nhãn dễ nhầm (`open_question` vs `curiosity_gap`; `hot_take` vs `contrarian_claim`; `content_angle` vs `engagement_driver`).

## 4. Hành trình dữ liệu End-to-End (6 chặng)

```mermaid
flowchart LR
    S1["1. Ingest & Preprocess"] --> S2["2. 2-Pass Tagging (LLM)"]
    S2 --> S3["3. Outlier Filter (Python/SQL)"]
    S3 --> S4["4. Pattern Mining & Stats"]
    S4 --> S5["5. Content Matrix & Script Agent"]
    S5 --> S6["6. Critic Gate & Evals Loop"]
    S6 -. "Feedback / Golden Dataset" .-> S2
```

- **Chặng 1 — Ingest & Preprocess *(Code + Whisper/OCR)*:**
  - Tính **`content_hash`** ngay khi nhận input → trùng hash thì trả cache, **không gọi lại LLM**.
  - **Video:** `ffmpeg` tách audio + keyframe (scene detection) → Whisper lấy transcript có timestamp → Vision/OCR đọc chữ đè trên màn hình.
  - **Text:** chuẩn hóa khoảng trắng, tách đoạn / chuỗi thread / slide carousel.
- **Chặng 2 — 2-Pass Structured Tagging *(LLM + Pydantic)*:**
  - **Pass 1 (Segmentation):** cắt nội dung thành từng đoạn chức năng (`0–3s`, `3–12s`, ... hoặc đoạn mở/thân/kết).
  - **Pass 2 (Classification):** nạp đúng schema (`video` hoặc `text`), bắt LLM trả JSON kèm `evidence_quotes` → validate bằng **Pydantic** (retry nếu sai schema) → lưu **PostgreSQL + `pgvector`**.
- **Chặng 3 — Deterministic Outlier Filtering *(Python / SQL — 0đ token)*:**
  - **Tầng 1 (Đột biến):** `outlier_score = post_views / median_views_last_20_posts_same_channel`. Mặc định `>= 2.5` → `winner`; giữ nhóm dưới median làm `loser`. *(Fallback cold-start khi kênh `< 20` bài: dùng median toàn tập dữ liệu cùng nền tảng).*
  - **Tầng 2 (Tín hiệu thuật toán):** Threads `replies / likes >= 0.15`; Facebook `shares / likes >= 0.10` hoặc `saves` top đầu; TikTok `(shares + saves) / views` hoặc `completion_rate` vượt median kênh.
  - **Tầng 3 (Quota phễu):** cấu hình mặc định **`60% TOFU | 30% MOFU | 10% BOFU`**.
- **Chặng 4 — Pattern Mining & Analytics *(LLM + SQL)*:**
  - Chỉ chạy deconstruction trên bài **`winner`**: LLM rút gọn thành **`skeleton_template`** (xóa dữ liệu riêng của bài gốc).
  - SQL thống kê tần suất các cặp nhãn thắng (vd: `content_pillar + hook_type + format`) theo từng nền tảng.
- **Chặng 5 — Content Matrix & Script Agent *(Hybrid RAG + LLM)*:**
  - Nhận **Input Brief** của user (sản phẩm, thông số thật, đối tượng, nền tảng, tầng phễu, mục tiêu).
  - **Hybrid RAG:** Lọc cứng `platform + funnel_stage + performance_tier='winner'` trong Postgres, kết hợp **vector similarity** trên nỗi đau để bốc **top 3 pattern thắng**.
  - Nhân chéo `[Chủ đề cốt lõi] × [Top skeleton_template]` theo quota `60/30/10` → xuất kịch bản Video (dạng module lắp ghép) hoặc bài Threads/FB.
- **Chặng 6 — Critic Gate & Evaluation Loop *(Code + LLM + Golden Dataset)*:**
  - **Code check (tất định):** Threads `<20 từ/câu`, `<3 dòng/đoạn`, độ dài đúng `length_bucket` / `duration_bucket`.
  - **LLM Critic (ngữ nghĩa):** `psych_triggers` có khớp `funnel_stage`? Có bịa công dụng ngoài Input Brief? Gắn cảnh báo `compliance_risk` và chặn từ sáo rỗng (*“mùi AI”*: siêu phẩm, đỉnh cao, hoàn hảo).
  - **`evals/`:** Chạy tự động trên **Golden Dataset 30–50 mẫu tự gán nhãn** để đo `Accuracy`, `F1-score`, latency và chi phí/item.

## 5. Ba quy tắc kiến trúc Dev KHÔNG được phá vỡ

1. **LLM làm ngữ nghĩa, Code/SQL làm toán:** Không bảo LLM chia `outlier_score`, đếm số từ/dòng hay thống kê tần suất nhãn.
2. **Ngưỡng lọc nằm trong config, không nằm trong prompt:** `2.5`, `0.15`, `0.10`, `60/30/10` là tham số theo từng ngách/mục tiêu.
3. **Cache `content_hash` + Async Job cho Video:** Video xử lý nặng (`ffmpeg` + Whisper + OCR) bắt buộc chạy nền qua **Redis worker** và đẩy tiến độ về UI qua **SSE**.

## 6. Tech Stack & Thứ tự triển khai khuyến nghị

- **Stack gợi ý:** Next.js (TS, Tailwind, SSE) · FastAPI (Python) · Redis + Celery/ARQ · PostgreSQL + `pgvector` · `ffmpeg` + Whisper + Vision/OCR · Langfuse/OpenTelemetry + `evals/`.
- **Thứ tự code để sớm có sản phẩm chạy được:**
  1. Dựng Postgres + `pgvector` + Pydantic models khớp 100% 2 file schema.
  2. Làm thông **nhánh Text (Threads/FB)** trước: Ingest + `content_hash` → 2-Pass Tagging → Outlier Filter → `skeleton_template`.
  3. Cắm **nhánh Video (Async Worker + `ffmpeg`/Whisper/OCR)**, rồi tới **Hybrid RAG + Script Agent + Critic Gate**.
  4. Dựng **UI Next.js** kèm 20–30 mẫu seed sẵn và bộ **`evals/`** để chứng minh chất lượng bằng số liệu thật.

## Liên kết liên quan
- [[system-workflow-architecture|System Workflow & Architecture (`ACI`)]]
- [[labeling-schema-video|Labeling Schema — Short-Form Video (TikTok / Reels)]]
- [[labeling-schema-text|Labeling Schema — Short-Form Text & Carousel (Threads / Facebook)]]
