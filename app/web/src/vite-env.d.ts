/// <reference types="vite/client" />
interface ImportMetaEnv { readonly VITE_API?: 'mock' | 'http' }
interface ImportMeta { readonly env: ImportMetaEnv }
