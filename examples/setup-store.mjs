import {Pool} from 'pg'
import {createPostgresStore} from '@seeridia/authority-server'
if(!process.env.DATABASE_URL)throw Error('Set DATABASE_URL for your application database')
const pool=new Pool({connectionString:process.env.DATABASE_URL})
try{await createPostgresStore(pool).setup()}finally{await pool.end()}
