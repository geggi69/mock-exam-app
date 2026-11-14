# Mockly — mock exam practice

A lightweight exam-practice web app. Import a question bank, generate balanced sets by topic, take multi-answer exams one question at a time, and review scores and explanations.

## Run it

Serve this folder with any static web server, then open its `index.html`. For example:

```sh
python3 -m http.server 8000
```

Open `http://localhost:8000`. Static hosting and the app have no server or paid service requirement. Question files are processed in the browser and exam data is stored in this browser's IndexedDB; it is not uploaded to a server. Clearing browser/site data removes the saved exams.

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

## Exam sets and results

Set the number of questions and sets, then assign a percentage to each topic (the total must be 100%). Each set gets the requested distribution using largest-remainder rounding; questions are sampled without duplicates within that set and can recur across sets. Every set must have enough questions available for its topic quota.

Selections, review flags, and in-progress attempts are saved as you go. Mark questions during a set, open the marked-question list from the final question, and jump back to any marked question before submitting. Completed attempts show the score and per-topic performance split by marked and unmarked questions. The exam dashboard also shows cumulative topic stats, and completed recent-activity entries open their attempt results. Incorrect answers link to the original explanation and correct answer.

## Architecture

- **Frontend:** static HTML, CSS, and vanilla JavaScript
- **Persistence:** browser IndexedDB
- **Spreadsheet parsing:** SheetJS in-browser
- **Hosting:** any static web host (including free static hosting)
