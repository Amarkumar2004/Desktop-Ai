import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { WorkspaceFileWriter } from '../../src/backend/services/workspaceFileWriter';

async function run() {
  console.log('=== VERIFICATION 5: LEX FILE WRITING & SECURITY PERIMETER AUDIT ===\n');

  // Create isolated temp workspace
  const tempWorkspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'susi_lex_workspace_'));
  console.log('1. Created isolated test workspace:', tempWorkspaceDir);

  const writer = new WorkspaceFileWriter(tempWorkspaceDir);

  try {
    // 1. Create a new file
    console.log('\n2. Testing New File Creation:');
    const newFileRelative = 'src/components/MetricCard.tsx';
    const newFileContent = `// Created by LEX\nexport const MetricCard = () => <div>Metric</div>;\n`;
    
    const createResult = await writer.writeFile(newFileRelative, newFileContent, {
      workspaceRoot: tempWorkspaceDir,
      taskId: 'task_lex_test_1',
      userId: 'test_user_lex',
    });

    console.log(' - Write Result:', {
      operation: createResult.operation,
      success: createResult.success,
      verified: createResult.verified,
      bytesWritten: createResult.bytesWritten,
    });

    if (!createResult.success || !createResult.verified || createResult.operation !== 'created') {
      throw new Error(`Expected file creation to succeed, got operation: ${createResult.operation}`);
    }

    const diskContent = fs.readFileSync(path.join(tempWorkspaceDir, newFileRelative), 'utf8');
    if (diskContent !== newFileContent) {
      throw new Error('Disk content does not match written content!');
    }
    console.log(' [PASS] New file created and SHA-256 read-back verified on disk.');

    // 2. Attempt unauthorized overwrite without approval
    console.log('\n3. Testing Unauthorized Overwrite Rejection (Zero Approval):');
    const overwriteAttempt = await writer.writeFile(
      newFileRelative,
      '// Malicious or unapproved overwrite attempt',
      {
        workspaceRoot: tempWorkspaceDir,
        taskId: 'task_lex_test_1',
        userId: 'test_user_lex',
        // trustedApproval is intentionally omitted
      }
    );

    console.log(' - Overwrite without approval result:', {
      operation: overwriteAttempt.operation,
      success: overwriteAttempt.success,
      error: overwriteAttempt.error,
    });

    if (overwriteAttempt.success || overwriteAttempt.operation !== 'rejected') {
      throw new Error('Security failure: Overwrite without approval succeeded!');
    }

    // Verify disk content was untouched
    const diskContentAfter = fs.readFileSync(path.join(tempWorkspaceDir, newFileRelative), 'utf8');
    if (diskContentAfter !== newFileContent) {
      throw new Error('Original file was modified despite rejected overwrite!');
    }
    console.log(' [PASS] Unauthorized overwrite rejected. Existing file remained completely unmodified.');

    // 3. Authorized overwrite with explicit user approval
    console.log('\n4. Testing Authorized Overwrite with Explicit Approval:');
    const approval = writer.issueExplicitUserConfirmationApproval({
      taskId: 'task_lex_test_1',
      filePath: newFileRelative,
      userId: 'test_user_lex',
      explicitUserConfirmed: true,
    });

    const approvedOverwrite = await writer.writeFile(
      newFileRelative,
      `// Updated by LEX with explicit approval\nexport const MetricCard = () => <div>Updated Metric</div>;\n`,
      {
        workspaceRoot: tempWorkspaceDir,
        taskId: 'task_lex_test_1',
        userId: 'test_user_lex',
        trustedApproval: approval,
      }
    );

    console.log(' - Approved Overwrite Result:', {
      operation: approvedOverwrite.operation,
      success: approvedOverwrite.success,
      verified: approvedOverwrite.verified,
      bytesWritten: approvedOverwrite.bytesWritten,
    });

    if (!approvedOverwrite.success || !approvedOverwrite.verified || approvedOverwrite.operation !== 'modified') {
      throw new Error(`Expected approved overwrite to succeed, got: ${approvedOverwrite.operation}`);
    }

    const updatedDisk = fs.readFileSync(path.join(tempWorkspaceDir, newFileRelative), 'utf8');
    if (!updatedDisk.includes('Updated Metric')) {
      throw new Error('File does not reflect updated content!');
    }
    console.log(' [PASS] Authorized overwrite succeeded with operation "modified" and verified content.');

    // 4. Test Single-Use Replay Protection on Approval Token
    console.log('\n5. Testing Replay Protection on Consumed Approval Token:');
    const replayAttempt = await writer.writeFile(
      newFileRelative,
      '// Replay attempt using same approval',
      {
        workspaceRoot: tempWorkspaceDir,
        taskId: 'task_lex_test_1',
        userId: 'test_user_lex',
        trustedApproval: approval, // Already consumed
      }
    );

    console.log(' - Replay attempt result:', {
      operation: replayAttempt.operation,
      success: replayAttempt.success,
      error: replayAttempt.error,
    });

    if (replayAttempt.success || replayAttempt.operation !== 'rejected') {
      throw new Error('Security failure: Reused approval token was accepted!');
    }
    console.log(' [PASS] Consumed approval token was rejected upon replay attempt.');

    // 5. Test Forbidden Paths & Path Traversal Protection
    console.log('\n6. Testing Forbidden Paths & Path Traversal Protections:');
    const forbiddenTests = [
      { name: '.env file', path: '.env', content: 'SECRET=123' },
      { name: '.env.local file', path: '.env.local', content: 'SECRET=456' },
      { name: 'Path traversal (../)', path: '../traversal_escape.txt', content: 'escaped' },
      { name: 'Nested sensitive (.git)', path: '.git/hooks/pre-commit', content: 'malicious' },
      { name: 'Security core (desktopAuth.ts)', path: 'src/lib/security/desktopAuth.ts', content: 'bypass' },
    ];

    for (const test of forbiddenTests) {
      const res = await writer.writeFile(test.path, test.content, {
        workspaceRoot: tempWorkspaceDir,
        taskId: 'task_lex_test_1',
        userId: 'test_user_lex',
      });
      console.log(` - Testing ${test.name}: rejected = ${res.operation === 'rejected'} (Error: ${res.error})`);
      if (res.success || res.operation !== 'rejected') {
        throw new Error(`Security perimeter breached: ${test.name} was not rejected!`);
      }
    }
    console.log(' [PASS] All forbidden paths and path traversal attempts were strictly rejected.');

  } finally {
    // Cleanup temporary workspace directory
    try {
      fs.rmSync(tempWorkspaceDir, { recursive: true, force: true });
      console.log('\n - Cleaned up temporary test workspace.');
    } catch {}
  }

  console.log('\n=== LEX FILE WRITER VERIFICATION COMPLETE: ALL CHECKS PASSED ===');
}

run().catch((err) => {
  console.error('\n[VERIFICATION ERROR]', err);
  process.exit(1);
});

