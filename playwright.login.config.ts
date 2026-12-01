import { defineConfig } from '@playwright/test';
import config from './playwright.cardio.config';

// Login recovery tests use mocked API responses and never access real accounts.
export default defineConfig({ ...config, testDir: './tests/login' });
