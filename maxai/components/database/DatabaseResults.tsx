import type { runDatabaseTool } from "../../lib/tools/databaseTool";

type Output = Awaited<ReturnType<typeof runDatabaseTool>>;
type Props = { result?: Output; failed?: boolean; pending?: boolean };

export default function DatabaseResults({ result, failed, pending }: Props) {
  if (failed) return <p role="alert">Unable to run that database query. Try different filters.</p>;
  if (!result) return <p role="status">{pending ? "Searching the database…" : "Database query stopped."}</p>;
  if ("error" in result) return <p role="alert">{result.error}</p>;

  const { collection, columns, records, totalResults, page, totalPages, operation } = result;
  if (!records.length) return <p role="status">{totalResults
    ? "No results on this page. Try an earlier page."
    : "No matching records found."}</p>;

  return (
    <section aria-label={collection + " results"}>
      <table tabIndex={0} aria-label={collection + " " + operation}>
        <thead>
          <tr>{columns.map(column => (
            <th scope="col" key={column}>{column === "value" ? operation : column}</th>
          ))}</tr>
        </thead>
        <tbody>
          {records.map((row, index) => (
            <tr key={index}>
              {columns.map(column => <td key={column}>{row[column] ?? "—"}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="progress">
        {collection} · {totalResults} {totalResults === 1 ? "row" : "rows"} · Page {page} of {totalPages}
      </p>
    </section>
  );
}
