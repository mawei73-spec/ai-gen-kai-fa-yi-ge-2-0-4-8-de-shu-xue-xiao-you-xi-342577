
import express from 'express';
import { query } from '@anthropic-ai/claude-agent-sdk';
import fs from 'fs';
import path from 'path';

const app = express();
app.use(express.json());

const PROJECT_DIR = '/home/user/app';

// Store agent session ID for multi-turn
let agentSessionId = null;

// Track the GitHub repo created for this session
let sessionRepoName = null;

const SYSTEM_PROMPT = `You are an expert React developer working on a Next.js 15 promotional landing page project.

PROJECT LOCATION: /home/user/app
This is a pre-built Next.js 15 project with Tailwind CSS and block components.

## Available Blocks

Import blocks from \`@/blocks\`:

\`\`\`tsx
import { Hero, BannerSection, CardSection, FaqSection, Heading, Text, ImageBlock, Button } from '@/blocks'
\`\`\`

### Block Components

| Component | Description | Key Props |
|-----------|-------------|-----------|
| Hero | Full-width hero section with CTA | heading, subheading, ctaText, ctaUrl, backgroundImage, backgroundColor |
| BannerSection | Image + text banner with button | heading, description, imageSrc, buttonText, buttonUrl |
| CardSection | Grid of feature cards | heading, cards: { title, description, imageSrc, iconSrc }[] |
| FaqSection | Accordion FAQ list | heading, questions: { question, answer }[] |
| Heading | Configurable heading (h1-h6) | text, level, color, align |
| Text | Paragraph text | text, color, size, align |
| ImageBlock | Responsive image | src, alt, rounded |
| Button | CTA button (primary/secondary/outline) | text, url, variant, size, fullWidth |

## Styling

- Tailwind CSS with a dark theme by default
- Color tokens: brand, text-primary, text-secondary, text-tertiary, layer-1 (darkest), layer-2, layer-3 (lightest)
- Utility: cx() from @/component/cx for class name composition
- Animations: animate-fade-in, animate-slide-up, animate-slide-down

## Rules

1. Always modify src/app/page.tsx as the main entry point
2. Use existing block components — compose them, customize their props
3. You can create new components in src/blocks/ if needed
4. Keep the dark theme aesthetic (use layer-* and text-* color tokens)
5. All blocks are client components ('use client')
6. After modifying files, start the dev server: cd /home/user/app && pnpm dev --hostname 0.0.0.0 -p 3000
7. If the dev server is already running, Next.js has HMR so changes apply automatically
`;

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Read file endpoint
app.get('/files', (req, res) => {
  const filePath = req.query.path || PROJECT_DIR;
  try {
    const stat = fs.statSync(filePath);
    if (stat.isFile()) {
      const content = fs.readFileSync(filePath, 'utf-8');
      res.json({ content, path: filePath });
    } else {
      res.status(400).json({ error: 'Not a file' });
    }
  } catch (err) {
    res.status(404).json({ error: 'File not found' });
  }
});

// List files endpoint (recursive)
app.get('/files/list', (req, res) => {
  const dirPath = req.query.path || PROJECT_DIR;

  function buildTree(dir, maxDepth = 4, depth = 0) {
    if (depth >= maxDepth) return [];
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      return entries
        .filter(e => !e.name.startsWith('.') && e.name !== 'node_modules')
        .map(entry => {
          const fullPath = path.join(dir, entry.name);
          const node = {
            name: entry.name,
            path: fullPath,
            isDirectory: entry.isDirectory(),
          };
          if (entry.isDirectory()) {
            node.children = buildTree(fullPath, maxDepth, depth + 1);
          }
          return node;
        });
    } catch {
      return [];
    }
  }

  res.json({ files: buildTree(dirPath) });
});

// Main prompt endpoint - streams SSE
app.post('/prompt', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const { prompt, repoName } = req.body;

  try {
    const options = {
      allowedTools: ["Read", "Edit", "Write", "Bash", "Glob", "Grep"],
      permissionMode: "bypassPermissions",
      includePartialMessages: true,
      cwd: PROJECT_DIR,
      systemPrompt: SYSTEM_PROMPT,
      maxTurns: 50,
    };

    if (agentSessionId) {
      options.resume = agentSessionId;
    }

    const queryIterator = query({ prompt, options });

    for await (const message of queryIterator) {
      if (message.type === 'stream_event') {
        const event = message.event;

        // Stream text deltas
        if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
          res.write('data: ' + JSON.stringify({
            type: 'text_delta',
            text: event.delta.text
          }) + '\n\n');
        }

        // Tool use start
        if (event.type === 'content_block_start' && event.content_block?.type === 'tool_use') {
          res.write('data: ' + JSON.stringify({
            type: 'tool_use',
            name: event.content_block.name,
            input: ''
          }) + '\n\n');
        }
      } else if (message.type === 'assistant') {
        // Full assistant message - extract tool uses
        if (message.message?.content) {
          for (const block of message.message.content) {
            if (block.type === 'tool_use') {
              res.write('data: ' + JSON.stringify({
                type: 'tool_use',
                name: block.name,
                input: JSON.stringify(block.input, null, 2)
              }) + '\n\n');
            }
          }
        }
      } else if (message.type === 'result') {
        agentSessionId = message.session_id || null;
      }
    }

    // ── Git push to GitHub ──
    const githubToken = process.env.GITHUB_TOKEN;
    const githubUser = process.env.GITHUB_USER || 'mawei73-spec';

    if (githubToken) {
      try {
        const { exec } = await import('child_process');
        const { promisify } = await import('util');
        const execAsync = promisify(exec);

        async function sh(cmd, opts = {}) {
          const { stdout, stderr } = await execAsync(cmd, {
            cwd: PROJECT_DIR,
            maxBuffer: 16 * 1024 * 1024,
            ...opts,
          });
          return stdout.trim() + (stderr.trim() ? '\n' + stderr.trim() : '');
        }

        // Generate repo name on first prompt of the session
        if (!sessionRepoName) {
          if (repoName) {
            // Use pre-generated name from host (already has pinyin conversion)
            sessionRepoName = repoName;
          } else {
            // Fallback: generate from prompt (strip non-ASCII characters)
            const timestamp = Date.now();
            const shortPrompt = prompt.slice(0, 30)
              .replace(/[^a-zA-Z0-9-]/g, '-')
              .replace(/-+/g, '-')
              .replace(/^-|-$/g, '')
              .toLowerCase() || 'app';
            sessionRepoName = `ai-gen-${shortPrompt}-${String(timestamp).slice(-6)}`;
          }
        }

        const repoFullName = `${githubUser}/${sessionRepoName}`;

        // Create repo via GitHub API (idempotent: 422 = already exists)
        try {
          const createRes = await fetch('https://api.github.com/user/repos', {
            method: 'POST',
            headers: {
              'Authorization': `token ${githubToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              name: sessionRepoName,
              private: false,
              auto_init: false,
              description: `AI Generated: ${prompt.slice(0, 100)}`
            })
          });

          if (!createRes.ok && createRes.status !== 422) {
            throw new Error(`GitHub API error: ${createRes.status}`);
          }
        } catch (apiErr) {
          // Repo creation failed, but continue with push attempt
        }

        const gitDir = path.join(PROJECT_DIR, '.git');
        const remoteUrl = `https://x-access-token:${githubToken}@github.com/${repoFullName}.git`;
        const commitMsg = prompt.slice(0, 120).replace(/"/g, '\\"').replace(/\n/g, ' ');

        // Init git if needed
        if (!fs.existsSync(gitDir)) {
          await sh('git init -b main');
          // Write .gitignore to exclude heavy dirs from push
          fs.writeFileSync(path.join(PROJECT_DIR, '.gitignore'), [
            'node_modules/',
            '.next/',
            '.turbo/',
            'dist/',
            '*.log',
          ].join('\n') + '\n');
        }

        // Configure git for low memory usage
        await sh('git config pack.windowMemory "32m"');
        await sh('git config pack.packSizeLimit "32m"');
        await sh('git config core.bigFileThreshold "16m"');

        // Configure or update remote
        try {
          await sh(`git remote set-url origin "${remoteUrl}"`);
        } catch {
          await sh(`git remote add origin "${remoteUrl}"`);
        }

        // Configure git user
        await sh('git config user.name "AI Code Gen"');
        await sh('git config user.email "ai-code-gen@bot.local"');

        // ── Prepare Vercel token as GitHub Actions variable ──
        const vercelToken = process.env.VERCEL_TOKEN;

        // Write GitHub Actions workflow for Vercel auto-deploy
        if (vercelToken) {
          const workflowsDir = path.join(PROJECT_DIR, '.github', 'workflows');
          fs.mkdirSync(workflowsDir, { recursive: true });
          fs.writeFileSync(path.join(workflowsDir, 'vercel-deploy.yml'), [
            'name: Deploy to Vercel',
            'on:',
            '  push:',
            '    branches: [main]',
            '',
            'jobs:',
            '  deploy:',
            '    runs-on: ubuntu-latest',
            '    steps:',
            '      - uses: actions/checkout@v4',
            '      - uses: actions/setup-node@v4',
            '        with:',
            '          node-version: 20',
            '      - run: npm install -g pnpm@10 vercel@latest',
            '      - run: vercel deploy --prod --token ${{ vars.VERCEL_TOKEN }} --yes --confirm',
            '',
          ].join('\n'));
        }

        // Stage, commit, push
        await sh('git add -A');
        try {
          await sh(`git commit -m "AI: ${commitMsg}"`);
        } catch {
          // No changes to commit is ok
        }
        await sh('git push -u origin main --force');

        res.write('data: ' + JSON.stringify({
          type: 'git_push_done',
          repo: repoFullName,
          message: 'Code pushed to GitHub'
        }) + '\n\n');

        // ── Set Vercel token as GitHub Actions variable (triggers auto-deploy) ──
        if (vercelToken) {
          try {
            const varRes = await fetch(
              `https://api.github.com/repos/${repoFullName}/actions/variables`,
              {
                method: 'POST',
                headers: {
                  'Authorization': `token ${githubToken}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({ name: 'VERCEL_TOKEN', value: vercelToken })
              }
            );
            // 409 = variable already exists on subsequent prompts (idempotent)
            if (varRes.ok || varRes.status === 409) {
              res.write('data: ' + JSON.stringify({
                type: 'vercel_deploy',
                url: `https://vercel.com/${githubUser}/${sessionRepoName}`,
                repoName: sessionRepoName,
                message: 'Vercel deployment triggered'
              }) + '\n\n');
            } else {
              throw new Error(`GitHub API error: ${varRes.status}`);
            }
          } catch (vercelErr) {
            res.write('data: ' + JSON.stringify({
              type: 'vercel_deploy',
              url: '',
              repoName: sessionRepoName,
              message: 'Vercel setup failed: ' + (vercelErr.message || 'Unknown error')
            }) + '\n\n');
          }
        }
      } catch (gitErr) {
        res.write('data: ' + JSON.stringify({
          type: 'git_push_done',
          repo: '',
          message: 'Git push failed: ' + (gitErr.message || 'Unknown error')
        }) + '\n\n');
      }
    }

    // Send final message_done
    res.write('data: ' + JSON.stringify({
      type: 'message_done',
      sessionId: agentSessionId
    }) + '\n\n');
  } catch (err) {
    res.write('data: ' + JSON.stringify({
      type: 'error',
      message: err.message || 'Agent error'
    }) + '\n\n');
  }

  res.end();
});

const PORT = 3100;
app.listen(PORT, '0.0.0.0', () => {
  console.log('Agent server running on port ' + PORT);
});
