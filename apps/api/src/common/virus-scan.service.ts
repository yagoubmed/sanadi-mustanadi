import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import * as net from 'net';
import { env } from './env';

/**
 * ClamAV client that scans files via TCP connection to clamd daemon.
 * Falls back to "allow" mode if ClamAV is unavailable (configured via CLAMAV_ENABLED).
 */
@Injectable()
export class VirusScanService {
  private readonly logger = new Logger(VirusScanService.name);
  private readonly clamavHost: string;
  private readonly clamavPort: number;
  private readonly enabled: boolean;

  constructor() {
    this.enabled = process.env.CLAMAV_ENABLED === 'true';
    this.clamavHost = process.env.CLAMAV_HOST || 'localhost';
    this.clamavPort = Number(process.env.CLAMAV_PORT || 3310);

    if (this.enabled) {
      this.logger.log(`ClamAV virus scanning enabled at ${this.clamavHost}:${this.clamavPort}`);
    } else {
      this.logger.warn('ClamAV virus scanning disabled - files will not be scanned for malware');
    }
  }

  /**
   * Scan a file buffer for viruses using ClamAV INSTREAM command.
   * Throws BadRequestException if a virus is found.
   * Resolves without error if ClamAV is disabled or no virus found.
   */
  async scanBuffer(buffer: Buffer, filename: string): Promise<void> {
    if (!this.enabled) return;

    return new Promise((resolve, reject) => {
      const socket = new net.Socket();
      let response = '';
      let timedOut = false;

      const timeout = setTimeout(() => {
        timedOut = true;
        socket.destroy();
        reject(new Error('ClamAV scan timed out'));
      }, 30000);

      socket.connect(this.clamavPort, this.clamavHost, () => {
        // Send INSTREAM command
        socket.write(`zINSTREAM\0`);
        socket.write(buffer);
        socket.write('\0');
        socket.end();
      });

      socket.on('data', (data) => {
        response += data.toString();
      });

      socket.on('close', () => {
        clearTimeout(timeout);
        if (timedOut) return;

        // ClamAV response format: "stream: OK\0" or "stream: FOUND <virus-name>\0"
        const isClean = response.includes('OK');
        const isInfected = response.includes('FOUND');

        if (isInfected) {
          const match = response.match(/FOUND\s+(.+)/);
          const virusName = match ? match[1] : 'unknown';
          this.logger.warn(`Virus detected in ${filename}: ${virusName}`);
          reject(new BadRequestException(`File rejected: malware detected (${virusName})`));
        } else if (isClean) {
          this.logger.log(`File ${filename} passed virus scan`);
          resolve();
        } else {
          this.logger.warn(`Unexpected ClamAV response for ${filename}: ${response}`);
          // Fail closed - reject if we can't confirm it's clean
          reject(new BadRequestException('File scan returned inconclusive result'));
        }
      });

      socket.on('error', (err) => {
        clearTimeout(timeout);
        this.logger.error(`ClamAV connection error: ${err.message}`);
        // Fail open if ClamAV is unreachable - log but don't block upload
        // In production, you may want to fail closed instead
        resolve();
      });
    });
  }
}
