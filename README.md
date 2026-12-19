# Mockly — mock exam practice

A lightweight exam-practice web app. Import a question bank, generate balanced sets by topic, take multi-answer exams one question at a time, and review scores and explanations.

## Run it

Serve this folder with any static web server, then open its `index.html`. For example:

```sh
python3 -m http.server 8000
```

Open `http://localhost:8000`. The app uses Supabase Authentication and the `public.exams` table for accounts and cloud-saved exam data. Set the project URL and publishable key in `supabase-config.js` before deploying. The publishable key is intended for browser use; never put a `service_role` or secret key in this file. Enable Row Level Security and the per-user policies on `public.exams` so each signed-in user can access only their own rows.

Sign up or sign in with email and password. If email confirmation is enabled in Supabase, confirm your address before signing in. Existing exams stored in this browser's IndexedDB are not uploaded automatically: use **Import from this device** after signing in. The import asks for confirmation and leaves the originals in the browser.

The spreadsheet reader (SheetJS) is loaded from jsDelivr, so an internet connection is required to import Excel or CSV files. No spreadsheet contents are sent to the CDN.

## Spreadsheet format

The first row must contain headers. Each subsequent row is one question. During setup, map columns for:

- Topic
- Question
- Options (one column with options separated by a newline, `|`, `;`, or `,`; or multiple columns, one per option)
- Correct answer (letter such as `A,C`, option number such as `1,3`, or exact option text; separate multiple answers with commas)
- Explanation (optional)
- Number of correct answers (either a constant of 1, 2, or 3 for the exam, or a mapped column)

Header names such as `Topic`, `Question`, `Options`, `Correct Answer`, and `Explanation` are detected automatically when possible. The user can choose the worksheet and change any mapping. Empty rows are ignored.

## Question photos

When creating an exam, tick **I have photos to add to some questions** if some questions need an image (a diagram, a screenshot, a table…). After the spreadsheet is loaded and the sets are generated, a photos step appears: one row per photo, with a dropdown listing every question, an image upload, a **+** button to add more rows, and a trash button on each row to remove it. **Previous** returns to the creation form; **Complete** saves the exam with its photos. The same question can receive several photos by adding several rows for it. Photos appear under the question during the exam and in the incorrect-answer review.

Photos are stored inside the exam data in Supabase (as data URLs on each question), so they follow the exam to any device. Large images are resized in the browser before saving (longest side 1600 px, JPEG) to keep the exam payload small; small images are kept as uploaded.

## Exam sets and results

Set the number of questions and sets, choose a passing score (62% by default), then assign a percentage to each topic (the total must be 100%). Each set gets the requested distribution using largest-remainder rounding; questions are sampled without duplicates within that set and can recur across sets. Every set must have enough questions available for its topic quota. The dashboard calculates the minimum number of correct answers needed to pass each set and shows the passing threshold on the score-over-time chart, with scores color-coded by performance. Topic tables use the same score bands for total, marked, and unmarked results, and show weighted averages for all three score columns.

Use **Question coverage** at the top of the exam dashboard to view all questions, or open a set tile to filter to that set. A dropdown switches between all questions and any set. Questions not included in any set are highlighted; create an additional set from those questions without changing existing sets.

Selections, review flags, and in-progress attempts are saved as you go. Mark questions during a set, open the marked-question list from the final question, and jump back to any marked question before submitting. Completed attempts show the score and per-topic performance split by marked and unmarked questions. The exam dashboard also shows cumulative topic stats, and completed recent-activity entries open their attempt results. Incorrect answers link to the original explanation and correct answer.

## Architecture

- **Frontend:** static HTML, CSS, and vanilla JavaScript
- **Persistence:** Supabase PostgreSQL with per-user Row Level Security
- **Spreadsheet parsing:** SheetJS in-browser
- **Hosting:** any static web host (including free static hosting)
