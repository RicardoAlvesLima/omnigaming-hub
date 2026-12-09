// SPDX-License-Identifier: GPL-3.0-or-later

//! Protobuf mínimo: só o que o login da Steam usa (inteiros, bytes/texto, fixed64 e float).

pub fn varint(buf: &mut Vec<u8>, mut v: u64) {
    loop {
        let b = (v & 0x7f) as u8;
        v >>= 7;
        if v == 0 {
            buf.push(b);
            return;
        }
        buf.push(b | 0x80);
    }
}

fn tag(buf: &mut Vec<u8>, field: u32, wire: u8) {
    varint(buf, ((field as u64) << 3) | wire as u64);
}

pub fn put_varint(buf: &mut Vec<u8>, field: u32, v: u64) {
    tag(buf, field, 0);
    varint(buf, v);
}

pub fn put_fixed64(buf: &mut Vec<u8>, field: u32, v: u64) {
    tag(buf, field, 1);
    buf.extend_from_slice(&v.to_le_bytes());
}

pub fn put_bytes(buf: &mut Vec<u8>, field: u32, data: &[u8]) {
    tag(buf, field, 2);
    varint(buf, data.len() as u64);
    buf.extend_from_slice(data);
}

pub fn put_str(buf: &mut Vec<u8>, field: u32, s: &str) {
    put_bytes(buf, field, s.as_bytes());
}

#[derive(Debug, Clone, PartialEq)]
pub enum Val<'a> {
    Varint(u64),
    Fixed64(u64),
    Fixed32(u32),
    Bytes(&'a [u8]),
}

pub type Fields<'a> = Vec<(u32, Val<'a>)>;

pub fn parse(data: &[u8]) -> Result<Fields<'_>, String> {
    let mut out = Vec::new();
    let mut pos = 0;
    let read_varint = |pos: &mut usize| -> Result<u64, String> {
        let mut v = 0u64;
        for shift in (0..70).step_by(7) {
            let b = *data.get(*pos).ok_or("protobuf cortado no meio")?;
            *pos += 1;
            v |= ((b & 0x7f) as u64) << shift;
            if b & 0x80 == 0 {
                return Ok(v);
            }
        }
        Err("inteiro protobuf grande demais".into())
    };
    while pos < data.len() {
        let key = read_varint(&mut pos)?;
        let (field, wire) = ((key >> 3) as u32, (key & 7) as u8);
        let val = match wire {
            0 => Val::Varint(read_varint(&mut pos)?),
            1 => {
                let b = data.get(pos..pos + 8).ok_or("fixed64 cortado")?;
                pos += 8;
                Val::Fixed64(u64::from_le_bytes(b.try_into().unwrap()))
            }
            2 => {
                let len = read_varint(&mut pos)? as usize;
                let b = data.get(pos..pos.checked_add(len).ok_or("tamanho inválido")?).ok_or("bytes cortados")?;
                pos += len;
                Val::Bytes(b)
            }
            5 => {
                let b = data.get(pos..pos + 4).ok_or("fixed32 cortado")?;
                pos += 4;
                Val::Fixed32(u32::from_le_bytes(b.try_into().unwrap()))
            }
            w => return Err(format!("tipo protobuf desconhecido ({w})")),
        };
        out.push((field, val));
    }
    Ok(out)
}

pub fn get_varint(f: &Fields, field: u32) -> Option<u64> {
    f.iter().find_map(|(n, v)| match (n, v) {
        (n, Val::Varint(x)) if *n == field => Some(*x),
        (n, Val::Fixed64(x)) if *n == field => Some(*x),
        _ => None,
    })
}

pub fn get_bytes<'a>(f: &Fields<'a>, field: u32) -> Option<&'a [u8]> {
    f.iter().find_map(|(n, v)| match (n, v) {
        (n, Val::Bytes(b)) if *n == field => Some(*b),
        _ => None,
    })
}

pub fn get_str(f: &Fields, field: u32) -> Option<String> {
    get_bytes(f, field).map(|b| String::from_utf8_lossy(b).into_owned())
}

pub fn get_f32(f: &Fields, field: u32) -> Option<f32> {
    f.iter().find_map(|(n, v)| match (n, v) {
        (n, Val::Fixed32(x)) if *n == field => Some(f32::from_bits(*x)),
        _ => None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_all_types() {
        let mut b = Vec::new();
        put_varint(&mut b, 1, 300);
        put_str(&mut b, 2, "olá");
        put_fixed64(&mut b, 3, 76561198000000001);
        tag(&mut b, 4, 5);
        b.extend_from_slice(&5.0f32.to_le_bytes());
        put_bytes(&mut b, 5, &[1, 2, 3]);
        let f = parse(&b).unwrap();
        assert_eq!(get_varint(&f, 1), Some(300));
        assert_eq!(get_str(&f, 2).as_deref(), Some("olá"));
        assert_eq!(get_varint(&f, 3), Some(76561198000000001));
        assert_eq!(get_f32(&f, 4), Some(5.0));
        assert_eq!(get_bytes(&f, 5), Some(&[1u8, 2, 3][..]));
    }

    #[test]
    fn known_encoding_from_protobuf_docs() {
        // exemplo da documentação oficial: campo 1 = 150 -> 08 96 01
        let mut b = Vec::new();
        put_varint(&mut b, 1, 150);
        assert_eq!(b, [0x08, 0x96, 0x01]);
    }

    #[test]
    fn rejects_truncated_input() {
        assert!(parse(&[0x0a, 0x05, 1, 2]).is_err());
        assert!(parse(&[0x80]).is_err());
    }
}
