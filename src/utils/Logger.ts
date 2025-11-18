import * as vscode from 'vscode';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export class Logger {
    private outputChannel: vscode.OutputChannel;
    private logLevel: LogLevel;

    constructor() {
        this.outputChannel = vscode.window.createOutputChannel('Smart Text Replacer');
        this.logLevel = this.getConfiguredLogLevel();
    }

    private getConfiguredLogLevel(): LogLevel {
        const config = vscode.workspace.getConfiguration('smartTextReplacer');
        return config.get<LogLevel>('logLevel', 'info');
    }

    private shouldLog(level: LogLevel): boolean {
        const levels: Record<LogLevel, number> = {
            debug: 0,
            info: 1,
            warn: 2,
            error: 3
        };
        return levels[level] >= levels[this.logLevel];
    }

    private formatMessage(level: LogLevel, message: string, ...args: any[]): string {
        const timestamp = new Date().toISOString();
        const formattedArgs = args.length > 0 ? ' ' + args.map(arg => 
            typeof arg === 'object' ? JSON.stringify(arg, null, 2) : String(arg)
        ).join(' ') : '';
        
        return `[${timestamp}] [${level.toUpperCase()}] ${message}${formattedArgs}`;
    }

    debug(message: string, ...args: any[]): void {
        if (this.shouldLog('debug')) {
            const formatted = this.formatMessage('debug', message, ...args);
            this.outputChannel.appendLine(formatted);
            console.debug(formatted);
        }
    }

    info(message: string, ...args: any[]): void {
        if (this.shouldLog('info')) {
            const formatted = this.formatMessage('info', message, ...args);
            this.outputChannel.appendLine(formatted);
            console.info(formatted);
        }
    }

    warn(message: string, ...args: any[]): void {
        if (this.shouldLog('warn')) {
            const formatted = this.formatMessage('warn', message, ...args);
            this.outputChannel.appendLine(formatted);
            console.warn(formatted);
        }
    }

    error(message: string, ...args: any[]): void {
        if (this.shouldLog('error')) {
            const formatted = this.formatMessage('error', message, ...args);
            this.outputChannel.appendLine(formatted);
            console.error(formatted);
        }
    }

    show(): void {
        this.outputChannel.show();
    }

    updateLogLevel(): void {
        this.logLevel = this.getConfiguredLogLevel();
        this.info(`日志级别已更新为: ${this.logLevel}`);
    }

    dispose(): void {
        this.outputChannel.dispose();
    }
}