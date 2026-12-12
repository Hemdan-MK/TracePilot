import { runEvaluationBenchmark } from "@tracepilot/evaluation";

async function main(): Promise<void> {
  const summary = await runEvaluationBenchmark();
  console.log(JSON.stringify(summary, null, 2));
}

void main();
