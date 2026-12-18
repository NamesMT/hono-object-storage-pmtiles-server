import { Hono } from 'hono'
import { tileServerRoutes } from './tile-server-routes'

export const app = new Hono()
  // Tile server APIs
  .route('', tileServerRoutes)
