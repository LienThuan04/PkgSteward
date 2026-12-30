import { PKGSTEWARD_DEFAULTS } from '../../runtime/defaults-loader.mjs';
import {
  COMPLETION_SHELLS,
  CONFIG_SUBCOMMANDS,
  PLUGIN_SUBCOMMANDS,
  TOP_LEVEL_COMMANDS,
  parseCommonFlags,
  suggestClosestToken,
} from './shared.mjs';

/**
 * Generates shell tab-completion scripts registering both `pkgsteward` and `pstw`.
 */
export function runCompletionCommand({
  restArgs = [],
  cliName = PKGSTEWARD_DEFAULTS.runtime.packageName,
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  const parsed = parseCommonFlags(restArgs, { knownFlags: [], valueFlags: [], maxPositionals: 1 });
  if (!parsed.ok) {
    stderr.write(`[${cliName}] ${parsed.message}\n`);
    return parsed.exitCode;
  }
  if (parsed.flags.help) {
    stdout.write(
      `Usage: ${cliName} completion <powershell|pwsh|bash|zsh>\n\n` +
        'Print shell tab-completion script registering both "pkgsteward" and "pstw".\n\n' +
        'Examples:\n' +
        `  ${cliName} completion powershell >> $PROFILE\n` +
        `  source <(${cliName} completion bash)\n` +
        `  ${cliName} completion zsh > ~/.zsh/completions/_pstw\n`,
    );
    return 0;
  }

  const shellRaw = parsed.positionals[0]?.trim().toLowerCase();
  if (!shellRaw) {
    stderr.write(`[${cliName}] Missing shell argument. Expected one of: ${COMPLETION_SHELLS.join(', ')}.\n`);
    return 2;
  }
  if (!COMPLETION_SHELLS.includes(shellRaw)) {
    const suggestion = suggestClosestToken(shellRaw, COMPLETION_SHELLS);
    const hint = suggestion ? ` Did you mean "${suggestion}"?` : '';
    stderr.write(`[${cliName}] Unsupported shell ${JSON.stringify(shellRaw)}.${hint} Supported: ${COMPLETION_SHELLS.join(', ')}.\n`);
    return 2;
  }

  const commands = TOP_LEVEL_COMMANDS.join(' ');
  const pluginSub = PLUGIN_SUBCOMMANDS.join(' ');
  const configSub = CONFIG_SUBCOMMANDS.join(' ');
  const shells = COMPLETION_SHELLS.join(' ');
  const commonFlags = [
    '--json',
    '--json-stream',
    '--plain',
    '--help',
    '--directory',
    '--full',
    '--profile',
    '--target',
    '--exclude',
    '--depth',
    '--top',
    '--sort',
    '--limit',
    '--older-than',
    '--min-size',
    '--size-unit',
    '--no-size',
    '--no-age',
    '--no-stats',
    '--include-sensitive',
    '--allow-sensitive',
    '--dry-run',
    '--yes',
    '--no-tui',
    '--hide-errors',
    '--check-update',
    '--data-dir',
    '--port',
    '--no-open',
    '--mode',
  ];
  const commonFlagsStr = commonFlags.join(' ');
  const primary = PKGSTEWARD_DEFAULTS.runtime.packageName;
  const alias = PKGSTEWARD_DEFAULTS.runtime.cliAlias;

  if (shellRaw === 'powershell' || shellRaw === 'pwsh') {
    const psList = (items) => items.map((s) => `'${s}'`).join(', ');
    stdout.write(
      `# PowerShell completion for ${primary} and ${alias}\n` +
        `$__pkgstewardScriptBlock = {\n` +
        `  param($wordToComplete, $commandAst, $cursorPosition)\n` +
        `  $tokens = $commandAst.CommandElements | ForEach-Object { $_.Extent.Text }\n` +
        `  $top = @(${psList(TOP_LEVEL_COMMANDS)})\n` +
        `  $flags = @(${psList(commonFlags)})\n` +
        `  if ($tokens.Count -ge 2 -and $tokens[1] -eq 'plugin') {\n` +
        `    $candidates = @(${psList(PLUGIN_SUBCOMMANDS)})\n` +
        `  } elseif ($tokens.Count -ge 2 -and $tokens[1] -eq 'config') {\n` +
        `    $candidates = @(${psList(CONFIG_SUBCOMMANDS)})\n` +
        `  } elseif ($tokens.Count -ge 2 -and $tokens[1] -eq 'completion') {\n` +
        `    $candidates = @(${psList(COMPLETION_SHELLS)})\n` +
        `  } elseif ($wordToComplete -like '-*') {\n` +
        `    $candidates = $flags\n` +
        `  } else {\n` +
        `    $candidates = $top\n` +
        `  }\n` +
        `  $candidates | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object {\n` +
        `    [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_)\n` +
        `  }\n` +
        `}\n` +
        `Register-ArgumentCompleter -Native -CommandName @('${primary}', '${alias}') -ScriptBlock $__pkgstewardScriptBlock\n`,
    );
    return 0;
  }

  if (shellRaw === 'bash') {
    stdout.write(
      `# Bash completion for ${primary} and ${alias}\n` +
        `_pkgsteward_completions() {\n` +
        `  local cur prev cmd\n` +
        `  cur="\${COMP_WORDS[COMP_CWORD]}"\n` +
        `  prev="\${COMP_WORDS[COMP_CWORD-1]}"\n` +
        `  cmd="\${COMP_WORDS[1]:-}"\n` +
        `  if [[ "$COMP_CWORD" -eq 1 ]]; then\n` +
        `    if [[ "$cur" == -* ]]; then\n` +
        `      COMPREPLY=( $(compgen -W "--port --no-open --mode --plain --json --version --help" -- "$cur") )\n` +
        `    else\n` +
        `      COMPREPLY=( $(compgen -W "${commands}" -- "$cur") )\n` +
        `    fi\n` +
        `    return\n` +
        `  fi\n` +
        `  case "$cmd" in\n` +
        `    plugin) COMPREPLY=( $(compgen -W "${pluginSub}" -- "$cur") ) ;;\n` +
        `    config) COMPREPLY=( $(compgen -W "${configSub}" -- "$cur") ) ;;\n` +
        `    completion) COMPREPLY=( $(compgen -W "${shells}" -- "$cur") ) ;;\n` +
        `    *) COMPREPLY=( $(compgen -W "${commonFlagsStr}" -- "$cur") ) ;;\n` +
        `  esac\n` +
        `}\n` +
        `complete -F _pkgsteward_completions ${primary} ${alias}\n`,
    );
    return 0;
  }

  stdout.write(
    `#compdef ${primary} ${alias}\n` +
      `_pkgsteward() {\n` +
      `  local -a top_commands\n` +
      `  top_commands=(${TOP_LEVEL_COMMANDS.map((c) => `'${c}'`).join(' ')})\n` +
      `  if (( CURRENT == 2 )); then\n` +
      `    _describe 'command' top_commands\n` +
      `    return\n` +
      `  fi\n` +
      `  case "\${words[2]}" in\n` +
      `    plugin) compadd -- ${pluginSub} ;;\n` +
      `    config) compadd -- ${configSub} ;;\n` +
      `    completion) compadd -- ${shells} ;;\n` +
      `    *) compadd -- ${commonFlagsStr} ;;\n` +
      `  esac\n` +
      `}\n` +
      `compdef _pkgsteward ${primary} ${alias}\n`,
  );
  return 0;
}
