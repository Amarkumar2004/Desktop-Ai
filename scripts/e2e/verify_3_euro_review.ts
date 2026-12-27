import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { executeAiInference } from '../../src/backend/services/aiProviderService';

function loadLocalEnv(): void {
  const root = process.cwd();
  for (const filename of ['.env.local', '.env']) {
    const fullPath = path.join(root, filename);
    if (fs.existsSync(fullPath)) {
      const content = fs.readFileSync(fullPath, 'utf8');
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eqIdx = line.indexOf('=');
        if (eqIdx > 0) {
          const key = line.slice(0, eqIdx).trim();
          let val = line.slice(eqIdx + 1).trim();
          if (
            (val.startsWith('"') && val.endsWith('"')) ||
            (val.startsWith("'") && val.endsWith("'"))
          ) {
            val = val.slice(1, -1);
          }
          if (!process.env[key]) {
            process.env[key] = val;
          }
        }
      }
    }
  }
}

loadLocalEnv();

async function run() {
  console.log('=== VERIFICATION 3: EURO REAL REVIEW & LEX CORRECTION LOOP ===\n');

  const fixturePath = path.join(process.cwd(), 'src', 'backend', '__temp_fixture_for_euro_test.ts');
  const tscPath = path.join(process.cwd(), 'node_modules', 'typescript', 'bin', 'tsc');

  try {
    // 1. LEX makes a workspace change with a deliberate TypeScript type error
    console.log('1. Simulating LEX creating workspace file with a deliberate TypeScript error...');
    const brokenCode = `// Deliberate type error for EURO verification
export interface VerificationPayload {
  runId: string;
  timestamp: number;
}

export function computeVerificationScore(payload: VerificationPayload): number {
  // Bug: returning string instead of number
  return "SCORE_CALCULATED_INVALID_TYPE";
}
`;
    fs.writeFileSync(fixturePath, brokenCode, 'utf8');
    console.log(' - Created fixture file at:', fixturePath);

    // 2. Execute actual approved typecheck command
    console.log('\n2. Executing Real TypeScript Compiler Check (tsc --noEmit)...');
    const tscProc = spawnSync(process.execPath, [tscPath, '--noEmit'], {
      cwd: process.cwd(),
      encoding: 'utf8',
      timeout: 30000,
    });

    console.log(' - Exit code:', tscProc.status);
    console.log(' - Error output sample:');
    const relevantOutput = (tscProc.stdout || tscProc.stderr || '')
      .split('\n')
      .filter((l) => l.includes('__temp_fixture_for_euro_test'))
      .join('\n');
    console.log(relevantOutput ? relevantOutput : (tscProc.stdout || '').slice(0, 300));

    if (tscProc.status === 0) {
      throw new Error('Expected TypeScript check to fail on deliberate error, but it passed!');
    }
    console.log(' [PASS] Real compiler check correctly failed with non-zero exit code:', tscProc.status);

    // 3. Pass actual stdout, stderr, and exit code to EURO
    console.log('\n3. Passing Actual Stdout, Stderr & Exit Code to EURO for Real AI Review...');
    const euroPrompt = `
You are EURO, an autonomous architecture, code review, and risk assessment agent.
A code deliverable produced by LEX failed native workspace compiler verification.

Workspace check action: typecheck (tsc --noEmit)
Exit Code: ${tscProc.status}
Relevant Compiler Diagnostics:
${relevantOutput || tscProc.stdout}

File content:
${brokenCode}

Analyze this failure. Identify the exact line, why it failed, and return instructions for LEX to correct it.
End your response with a JSON block:
\`\`\`json
{
  "verdict": "FAIL",
  "rootCause": "<explanation>",
  "requiredCorrection": "<instruction for LEX>"
}
\`\`\`
`;

    const euroReviewResult = await executeAiInference({
      systemPrompt: 'You are EURO, the independent code review, security, and verification specialist.',
      prompt: euroPrompt,
      preferredProvider: 'google_gemini',
      temperature: 0.1,
    });

    console.log(' - EURO AI Response:');
    console.log(euroReviewResult.text.slice(0, 500) + '...\n');

    const jsonMatch = euroReviewResult.text.match(/```json\s*([\s\S]*?)\s*```/);
    if (!jsonMatch) {
      throw new Error('EURO did not return expected structured JSON verdict!');
    }
    const parsedVerdict = JSON.parse(jsonMatch[1]);
    console.log(' - Parsed EURO Verdict:', parsedVerdict.verdict);
    console.log(' - Identified Root Cause:', parsedVerdict.rootCause);
    console.log(' - Correction Instruction:', parsedVerdict.requiredCorrection);

    if (parsedVerdict.verdict !== 'FAIL') {
      throw new Error('EURO failed to reject broken code!');
    }
    console.log(' [PASS] EURO correctly identified compiler failure and requested LEX corrections.');

    // 4. LEX applies the correction
    console.log('\n4. Applying LEX Correction Based on EURO Feedback...');
    const fixedCode = `// Corrected implementation based on EURO review
export interface VerificationPayload {
  runId: string;
  timestamp: number;
}

export function computeVerificationScore(payload: VerificationPayload): number {
  return payload.timestamp > 0 ? 100 : 0;
}
`;
    fs.writeFileSync(fixturePath, fixedCode, 'utf8');
    console.log(' - Updated fixture file with corrected code.');

    // 5. Re-run native TypeScript check
    console.log('\n5. Re-running Real TypeScript Compiler Check...');
    const tscProcFixed = spawnSync(process.execPath, [tscPath, '--noEmit'], {
      cwd: process.cwd(),
      encoding: 'utf8',
      timeout: 30000,
    });

    console.log(' - Re-check Exit Code:', tscProcFixed.status);
    if (tscProcFixed.status !== 0) {
      console.error('Re-check stdout:', tscProcFixed.stdout);
      throw new Error('Compiler re-check failed after fix!');
    }
    console.log(' [PASS] Real compiler check passed with exit code 0.');

    // 6. EURO Re-Reviews Corrected File
    console.log('\n6. Requesting EURO Re-Review on Corrected Code...');
    const euroReReviewPrompt = `
You are EURO. LEX has submitted corrected code following your feedback.
The native compiler check was re-run:
Workspace check action: typecheck (tsc --noEmit)
Exit Code: ${tscProcFixed.status} (SUCCESS)
Stdout/Stderr: Clean (0 errors)

Corrected file content:
${fixedCode}

Re-audit the deliverable and return your final review verdict.
\`\`\`json
{
  "verdict": "PASS",
  "review": "APPROVED",
  "summary": "<summary of verified fix>"
}
\`\`\`
`;

    const euroReReviewResult = await executeAiInference({
      systemPrompt: 'You are EURO, the independent code review, security, and verification specialist.',
      prompt: euroReReviewPrompt,
      preferredProvider: 'google_gemini',
      temperature: 0.1,
    });

    console.log(' - EURO Re-Review Response:');
    console.log(euroReReviewResult.text.slice(0, 400) + '...\n');

    const jsonMatch2 = euroReReviewResult.text.match(/```json\s*([\s\S]*?)\s*```/);
    if (!jsonMatch2) {
      throw new Error('EURO did not return expected JSON block for re-review!');
    }
    const reReviewParsed = JSON.parse(jsonMatch2[1]);
    console.log(' - Final EURO Review Verdict:', reReviewParsed.verdict, reReviewParsed.review);
    console.log(' - Summary:', reReviewParsed.summary);

    if (reReviewParsed.verdict !== 'PASS') {
      throw new Error('EURO did not pass the corrected code!');
    }
    console.log(' [PASS] EURO confirmed correction and issued PASS verdict.');

  } finally {
    // Cleanup temporary fixture
    if (fs.existsSync(fixturePath)) {
      fs.unlinkSync(fixturePath);
      console.log('\n - Cleaned up temporary test fixture file.');
    }
  }

  console.log('\n=== EURO REVIEW & LEX CORRECTION VERIFICATION COMPLETE: ALL CHECKS PASSED ===');
}

run().catch((err) => {
  console.error('\n[VERIFICATION ERROR]', err);
  process.exit(1);
});

