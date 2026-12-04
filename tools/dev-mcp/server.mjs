import { readdir, readFile, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { dirname, join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import { filterLogLines } from './redact.mjs';

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LOG_DIR = join(REPO_ROOT, 'temp');
const LOG_FILE_PATTERN = /^(mailsift|tb-ollama)-logs-[\w.:-]+\.txt$/;
const MAX_TAIL = 1000;

const text = (value) => ({ content: [{ type: 'text', text: value }] });
const json = (value) => text(JSON.stringify(value, null, 2));

async function listLogFiles() {
  const entries = await readdir(LOG_DIR).catch(() => []);
  const files = entries.filter((name) => LOG_FILE_PATTERN.test(name));
  return Promise.all(
    files.map(async (name) => {
      const info = await stat(join(LOG_DIR, name));
      return { name, bytes: info.size, modified: info.mtime.toISOString() };
    })
  );
}

async function resolveLogFile(name) {
  const files = await listLogFiles();
  if (name) {
    const safe = basename(name);
    if (!files.some((f) => f.name === safe)) {
      throw new Error(`Log file "${safe}" not found in temp/.`);
    }
    return safe;
  }
  if (files.length === 0) throw new Error('No exported log file in temp/.');
  return files.sort((a, b) => b.modified.localeCompare(a.modified))[0].name;
}

async function readFilteredLines(fileName) {
  const raw = await readFile(join(LOG_DIR, fileName), 'utf8');
  return filterLogLines(raw.split(/\r?\n/).filter((line) => line.length > 0));
}

async function git(args) {
  const { stdout } = await execFileAsync('git', args, { cwd: REPO_ROOT, maxBuffer: 1024 * 1024 });
  return stdout.trim();
}

const server = new McpServer({ name: 'mailsift-dev', version: '0.1.0' });

server.registerTool(
  'log_files',
  {
    description: 'List exported Mailsift log files in temp/ (name, size, modified time). No content.',
    inputSchema: z.object({}),
  },
  async () => json(await listLogFiles())
);

server.registerTool(
  'read_logs',
  {
    description:
      'Read the last lines of an exported log file. Only metadata messages are returned (scan counts, tag names, classification categories, errors without content). Everything else is hidden and only counted.',
    inputSchema: z.object({
      file: z.string().optional().describe('File name from log_files. Defaults to the most recent.'),
      tail: z.number().int().min(1).max(MAX_TAIL).optional().describe('Number of lines to read from the end (default 200).'),
      level: z.enum(['INFO', 'WARN', 'ERROR']).optional(),
    }),
  },
  async ({ file, tail = 200, level }) => {
    const name = await resolveLogFile(file);
    const { kept, hidden } = await readFilteredLines(name);
    const filtered = level ? kept.filter((line) => line.split(' ')[1] === level) : kept;
    return json({
      file: name,
      hiddenLines: hidden,
      lines: filtered.slice(-tail),
    });
  }
);

server.registerTool(
  'search_logs',
  {
    description: 'Search metadata log lines for a literal text. Same filtering as read_logs.',
    inputSchema: z.object({
      query: z.string().min(2).max(120),
      file: z.string().optional(),
      limit: z.number().int().min(1).max(500).optional(),
    }),
  },
  async ({ query, file, limit = 100 }) => {
    const name = await resolveLogFile(file);
    const { kept } = await readFilteredLines(name);
    const needle = query.toLowerCase();
    const matches = kept.filter((line) => line.toLowerCase().includes(needle));
    return json({ file: name, total: matches.length, lines: matches.slice(-limit) });
  }
);

server.registerTool(
  'project_status',
  {
    description: 'Current git branch, last commits and changed paths of the repository.',
    inputSchema: z.object({}),
  },
  async () => {
    const [branch, log, status] = await Promise.all([
      git(['branch', '--show-current']),
      git(['log', '-n', '8', '--format=%h %ad %s', '--date=short']),
      git(['status', '--short']),
    ]);
    return json({ branch, recentCommits: log.split('\n'), changedPaths: status ? status.split('\n') : [] });
  }
);

server.registerTool(
  'build_info',
  {
    description: 'Name, version, build mode and permissions of the built dist/manifest.json. No runtime data.',
    inputSchema: z.object({}),
  },
  async () => {
    const manifest = JSON.parse(await readFile(join(REPO_ROOT, 'dist', 'manifest.json'), 'utf8'));
    return json({
      name: manifest.name,
      version: manifest.version,
      mode: manifest.experiment_apis ? 'integrated' : 'standard',
      permissions: manifest.permissions,
    });
  }
);

server.registerTool(
  'typecheck',
  {
    description: 'Run pnpm typecheck in the repository and return the exit code and the last output lines.',
    inputSchema: z.object({}),
  },
  async () => {
    try {
      const { stdout, stderr } = await execFileAsync('pnpm', ['typecheck'], {
        cwd: REPO_ROOT,
        shell: true,
        maxBuffer: 4 * 1024 * 1024,
      });
      return json({ exitCode: 0, tail: (stdout + stderr).trim().split('\n').slice(-20) });
    } catch (error) {
      const output = `${error.stdout ?? ''}${error.stderr ?? ''}`.trim().split('\n');
      return json({ exitCode: error.code ?? 1, tail: output.slice(-20) });
    }
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
