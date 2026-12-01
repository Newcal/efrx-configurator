export type FieldType = 'u8' | 'i8' | 'u16' | 'i16' | 'u32' | 'i32' | 'u64' | 'i64' | 'f32' | 'f64' | 'char';

/** [name, type, arrayLength]; arrayLength 0 means a scalar. char arrays decode to strings. */
export type FieldDef = [string, FieldType, number];

export interface MessageDef {
  name: string;
  crc: number;
  fields: FieldDef[];
}

export type FieldValue = number | bigint | string | number[] | bigint[];

export interface MavMessage {
  msgid: number;
  name: string;
  sysid: number;
  compid: number;
  seq: number;
  fields: Record<string, FieldValue>;
}
